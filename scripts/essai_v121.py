"""V1.2.2, tout sauf la quantité de pluie (appelée V1.2.1 jusqu'au 01/01/2027) : une autre méthode, toujours avec les seuls relevés de la station. L'Oper (V1.1.1) et le Double (V1.1.6) ne changent pas.

Trois méthodes prévoient la même chose, et on fait la moyenne : leurs erreurs se compensent en partie.
  régression      la V1.1.6, telle quelle ;
  arbre boosté    LightGBM : des centaines de petits arbres de décision, chacun corrige les erreurs des précédents ;
  réseau          8 petits réseaux de neurones, qui lisent les relevés des 72 dernières heures et donnent les 25 échéances d'un coup.
Choix par paramètre (réglés sur janvier à juin 2026, vérifiés sur juillet à décembre) :
  température         moyenne des trois ; on revient à la V1.1.6 quand elle annonce un maximum de 28 °C (début) à 31 °C (en entier) ;
  humidité, vent, rafales   moyenne des trois, puis correction des erreurs récentes ;
  pression            moyenne des trois ;
  direction           moyenne de la V1.1.6 et de l'arbre ;
  pluie               celle de la V1.1.6 ; le risque des deux premières heures vient d'un arbre qui lit les relevés par 10 minutes.
L'arbre et le réseau réapprennent tous les trois mois, sur le passé seulement.

Lancer (une vingtaine de minutes ; demande lightgbm et torch) : python scripts/essai_v121.py, puis python scripts/essai_v12.py
Résultat : data/previsions/v1-2-1/rejeu-2026.csv.gz, lu par essai_v12.py pour la page Essais.
"""
import os
from concurrent.futures import ProcessPoolExecutor

os.environ.setdefault("OMP_NUM_THREADS", "1")  # un calcul par cœur : bien plus rapide ici que plusieurs cœurs par calcul

import numpy as np
import pandas as pd

import essai_v12 as essai
import forecast as fc

HOUR, LEADS = essai.HOUR, fc.POINTS
REPLAY = fc.OUT / "v1-2-1" / "rejeu-2026.csv.gz"
RIDGE = fc.OUT / "v1-5" / "rejeu-2026.csv.gz"  # la V1.1.6 rejouée (membres_v117.py --rejeu)
COLUMNS = {"T": "Temperature", "H": "Humidity", "P": "Pressure", "W": "WindStrength", "G": "GustStrength"}
FIRST = 200  # heures laissées au début, pour que toutes les variables existent
MONTHS = 3  # mois entre deux apprentissages
# Correction des erreurs récentes : (jours regardés, prudence, écart maximal entre les heures de départ)
CORRECTIONS = {"H": (30, 60, 1), "W": (30, 5, 1), "G": (60, 20, 12)}
HOT = (28, 31)  # maximum prévu (°C) entre lesquels on passe de la moyenne à la V1.1.6
NEAR_LEADS = 2  # échéances dont le risque de pluie vient des relevés par 10 minutes
TREES = {"objective": "l2", "learning_rate": 0.05, "num_leaves": 31, "min_data_in_leaf": 300, "feature_fraction": 0.5, "bagging_fraction": 0.5, "bagging_freq": 1, "lambda_l2": 10, "verbosity": -1, "num_threads": 1, "seed": 0}
RAIN_TREES = {**TREES, "objective": "binary", "learning_rate": 0.04, "num_leaves": 8, "min_data_in_leaf": 200, "feature_fraction": 0.3, "bagging_fraction": 0.6, "lambda_l2": 20}
NETS = [(0.3, 0.02), (0.5, 0.1)]  # oubli (dropout) et pénalité des poids ; 4 réseaux pour chacun


# --- variables explicatives : que du passé ---
def dew_point(temperature, humidity):
    """Point de rosée (°C), formule de Magnus."""
    g = np.log(np.clip(humidity, 1, 100) / 100) + 17.62 * temperature / (243.12 + temperature)
    return 243.12 * g / (17.62 - g)


def regular(hourly):
    """Relevés sur un axe d'heures sans trou : une heure manquante devient une ligne vide."""
    return hourly.reindex(pd.date_range(hourly.index[0], hourly.index[-1], freq="h"))


def longer(index):
    """L'axe des heures, prolongé jusqu'à la dernière échéance."""
    return index.append(pd.date_range(index[-1] + HOUR, periods=LEADS + 5, freq="h"))


def state(hourly):
    """État du temps à chaque heure : 67 variables (valeurs, évolutions, moyennes, extrêmes, pluie, durée sans pluie)."""
    f = hourly.ffill(limit=6)
    dew, out = dew_point(f["T"], f["H"]), {}
    out.update({name: f[name] for name in "THPWUVG"}, D=dew, R=f["R"])
    out.update({f"T-{lag}": f["T"] - f["T"].shift(lag) for lag in (1, 2, 3, 6, 9, 12, 18, 24, 48)})
    for lag in (3, 6, 12, 24):
        out[f"H-{lag}"], out[f"D-{lag}"] = f["H"] - f["H"].shift(lag), dew - dew.shift(lag)
    out.update({f"P-{lag}": f["P"] - f["P"].shift(lag) for lag in (1, 3, 6, 12, 24, 48)})
    out["P2"] = f["P"] - 2 * f["P"].shift(3) + f["P"].shift(6)
    out.update({f"{name}m{span}": f[name].rolling(span, min_periods=span // 2 + 1).mean() for span in (3, 6, 24) for name in "WUVG"})
    for name, values in (("T", f["T"]), ("D", dew), ("H", f["H"])):
        out.update({f"{name}mean{span}": values.rolling(span, min_periods=span // 2).mean() for span in (24, 72)})
        out[f"{name}min24"], out[f"{name}max24"] = values.rolling(24, min_periods=18).min(), values.rolling(24, min_periods=18).max()
    out["ecart"] = (out["Tmax24"] - out["Tmin24"]).shift(24)
    out["T7j"] = f["T"].rolling(168, min_periods=100).mean()
    out.update({f"R{span}": f["R"].rolling(span, min_periods=1).sum() for span in (1, 3, 6, 12, 24, 72)})
    dry = f["R"] < 0.1
    out["sec"] = dry.groupby((~dry).cumsum()).cumcount().clip(upper=240)
    out["Gmax24"] = f["G"].rolling(24, min_periods=12).max()
    return pd.DataFrame(out).astype("float32")


def rows(hourly, now, position, key):
    """Exemples de l'arbre, échéance après échéance : variables, cible, valeur de départ et heure prévue (numéro de ligne)."""
    index, count = longer(hourly.index), len(hourly)
    _, _, length, height = essai.sun(index)
    summed, clock, day = np.cumsum(height), index.hour.to_numpy(), index.dayofyear.to_numpy()
    filled, values = hourly[key].ffill(limit=6).to_numpy(), hourly[key].to_numpy()
    current, xs, ys = filled[position], [], []

    def at(line):  # valeur d'une heure déjà connue au départ, sinon rien
        return np.where((line >= 0) & (line <= position), filled[np.clip(line, 0, count - 1)], np.nan)

    for lead in range(LEADS):
        target = position + lead + 1
        days = [at(target - 24 * k) for k in (1, 2, 3)]  # même heure, les trois derniers jours
        xs.append(np.column_stack([now.to_numpy()[position], np.full(len(position), lead), clock[target], day[target], height[target], summed[target] - summed[position], height[position], length[target],
                                   days[0] - current, days[1] - current, days[0] - days[1], sum(days) / 3 - current, current - at(position - 24)]).astype("float32"))
        ys.append(np.where(target < count, values[np.clip(target, 0, count - 1)], np.nan))
    targets = np.concatenate([position + lead + 1 for lead in range(LEADS)])
    return np.concatenate(xs), np.concatenate(ys), np.tile(current, LEADS), targets


def batches(issues):
    """Émissions par paquets de MONTHS mois : le modèle est réappris au début de chacun."""
    group = (issues.year * 12 + issues.month - 1) // MONTHS
    return [np.flatnonzero(group == value) for value in np.unique(group)]


# --- méthode 2 : arbre boosté ---
def tree_model(hourly, now, key, last, examples=None):
    """Apprend l'arbre d'un paramètre sur ce qui était observé à l'heure numéro `last`. Il prévoit l'écart à la dernière valeur, ou la valeur pour U et V."""
    import lightgbm as lgb
    wind = key in fc.WIND_COMPONENTS
    x, y, start, target = examples or rows(hourly, now, np.arange(FIRST, len(hourly), 2), key)
    past = (target <= last) & ~np.isnan(y) & ~np.isnan(start)
    return lgb.train(TREES, lgb.Dataset(x[past], y[past] - (0 if wind else start[past])), 200 if wind else 300)


def tree_predict(model, hourly, now, position, key):
    """Applique un arbre appris : départs x échéances."""
    wanted, _, base, _ = rows(hourly, now, position, key)
    return (model.predict(wanted) + (0 if key in fc.WIND_COMPONENTS else base)).reshape(LEADS, -1).T


def tree(hourly, now, issues, key):
    """Prévisions de l'arbre boosté : émissions x échéances."""
    examples, out = rows(hourly, now, np.arange(FIRST, len(hourly), 2), key), np.empty((len(issues), LEADS))
    for mine in batches(issues):
        position = hourly.index.get_indexer(issues[mine] - HOUR)
        out[mine] = tree_predict(tree_model(hourly, now, key, position[0], examples), hourly, now, position, key)
    return out


# --- méthode 3 : réseau de neurones ---
def sequence(hourly, now, position):
    """Variables du réseau : les 72 dernières heures, la date, l'heure et la hauteur du soleil à venir."""
    f = hourly.ffill(limit=6)
    f = {**{name: f[name].to_numpy() for name in "THPWUVG"}, "D": dew_point(f["T"], f["H"]).to_numpy(), "R": np.log1p(f["R"].fillna(0)).to_numpy()}
    columns = []
    for name in "TDHP":
        columns += [f[name][position - lag] - f[name][position] for lag in (*range(1, 25), 30, 36, 42, 47, 48, 54, 60, 66, 72)]
    for name in "WUVGR":
        columns += [f[name][position - lag] for lag in (*range(13), 15, 18, 21, 24)]
    columns += [f[name][position] for name in "TDHP"] + [now[name].to_numpy()[position] for name in ("T7j", "Tmean72", "Dmean72", "R72", "sec", "ecart")]
    index = longer(hourly.index)
    height = essai.sun(index)[3]
    clock, day = 2 * np.pi * index.hour.to_numpy()[position] / 24, 2 * np.pi * index.dayofyear.to_numpy()[position] / 366
    columns += [np.sin(clock), np.cos(clock), np.sin(2 * clock), np.cos(2 * clock), np.sin(day), np.cos(day), np.sin(clock) * np.sin(day), np.sin(clock) * np.cos(day), np.cos(clock) * np.sin(day), np.cos(clock) * np.cos(day)]
    columns += [height[position + 1 + 3 * step] for step in range(9)]
    return np.column_stack(columns).astype("float32")


def train_network(x, y, seed, drop, decay):
    """Apprend un réseau sur les exemples x -> y (paramètres x échéances) ; renvoie ses poids, à donner à apply_network."""
    import torch
    from torch import nn
    torch.manual_seed(seed)
    torch.set_num_threads(1)
    center, width = x.mean(axis=0), x.std(axis=0) + 1e-6
    shift, scale = np.nanmean(y, axis=0), np.nanstd(y, axis=0)
    ready = lambda table: torch.tensor(np.clip((table - center) / width, -5, 5))
    inputs, goal = ready(x), (y - shift) / scale
    present, goal = torch.tensor(~np.isnan(goal)), torch.tensor(np.nan_to_num(goal))
    size, outputs, batch, rounds = x.shape[1], y.shape[1] * y.shape[2], 256, 12

    class Network(nn.Module):
        """Deux couches de 256 neurones, plus un lien direct (linéaire) entre l'entrée et la sortie."""
        def __init__(self):
            super().__init__()
            self.deep = nn.Sequential(nn.Linear(size, 256), nn.SiLU(), nn.Dropout(drop), nn.Linear(256, 256), nn.SiLU(), nn.Dropout(drop), nn.Linear(256, outputs))
            self.direct = nn.Linear(size, outputs)

        def forward(self, values):
            return (self.deep(values) + self.direct(values)).view(-1, *y.shape[1:])

    network = Network()
    optimizer = torch.optim.AdamW(network.parameters(), lr=1e-3, weight_decay=decay)
    steps = len(inputs) // batch
    speed = torch.optim.lr_scheduler.OneCycleLR(optimizer, 2e-3, steps * rounds)
    for _ in range(rounds):
        order = torch.randperm(len(inputs))
        for step in range(steps):
            chosen = order[step * batch:(step + 1) * batch]
            optimizer.zero_grad()
            gap = network(inputs[chosen]) - goal[chosen]
            (((gap * gap) * present[chosen]).sum() / present[chosen].sum()).backward()
            optimizer.step()
            speed.step()
    weights = {name.replace(".", "_"): value.detach().numpy() for name, value in network.named_parameters()}
    return {"center": center, "width": width, "shift": shift, "scale": scale, **weights}


def apply_network(weights, wanted):
    """Applique un réseau appris, avec numpy seul. Une valeur manquante est remplacée par sa moyenne."""
    x = np.clip((np.where(np.isnan(wanted), weights["center"], wanted) - weights["center"]) / weights["width"], -5, 5)
    values = x
    for layer in (0, 3, 6):
        values = values @ weights[f"deep_{layer}_weight"].T + weights[f"deep_{layer}_bias"]
        if layer < 6:
            values = values / (1 + np.exp(-values))  # SiLU
    values = values + x @ weights["direct_weight"].T + weights["direct_bias"]
    return values.reshape(-1, *weights["shift"].shape) * weights["scale"] + weights["shift"]


def network_examples(hourly, now):
    """Exemples du réseau : numéro de l'heure, variables, et écarts à la dernière valeur (paramètres x échéances)."""
    position, count, filled = np.arange(FIRST, len(hourly)), len(hourly), hourly.ffill(limit=6)
    target = position[:, None] + 1 + np.arange(LEADS)
    y = np.stack([np.where(target < count, hourly[key].to_numpy()[np.clip(target, 0, count - 1)], np.nan) - filled[key].to_numpy()[position][:, None] for key in COLUMNS], axis=1).astype("float32")
    return position, sequence(hourly, now, position), y


def train_networks(examples, last, drop, decay):
    """4 réseaux appris sur ce qui était observé à l'heure numéro `last`."""
    position, x, y = examples
    past = (position + LEADS <= last) & ~np.isnan(x).any(axis=1)
    return [train_network(x[past], y[past], seed, drop, decay) for seed in range(4)]


def network_predict(networks, hourly, now, position):
    """Moyenne des réseaux : {paramètre : départs x échéances}."""
    wanted, filled = sequence(hourly, now, position), hourly.ffill(limit=6)
    found = np.mean([apply_network(weights, wanted) for weights in networks], axis=0)
    return {key: found[:, k] + filled[key].to_numpy()[position][:, None] for k, key in enumerate(COLUMNS)}


def network(hourly, now, issues, drop, decay):
    """Prévisions moyennes de 4 réseaux : {paramètre : émissions x échéances}."""
    examples, out = network_examples(hourly, now), {key: np.empty((len(issues), LEADS)) for key in COLUMNS}
    for mine in batches(issues):
        here = hourly.index.get_indexer(issues[mine] - HOUR)
        for key, values in network_predict(train_networks(examples, here[0], drop, decay), hourly, now, here).items():
            out[key][mine] = values
    return out


# --- pluie des deux premières heures : relevés par 10 minutes ---
def ten_minutes(index):
    """Variables de la dernière heure et demie, par 10 minutes, pour chaque heure de `index` (jusqu'à la fin de l'heure)."""
    frames = [pd.read_csv(path).rename(columns=fc.LEGACY) for path in sorted(fc.DATA.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))
              if path.stat().st_size and path.stem >= index[0].strftime("%Y-%m-%d")]
    names = {"T": ("Temperature", "mean"), "H": ("Humidity", "mean"), "P": ("Pressure", "mean"), "W": ("WindStrength", "mean"), "G": ("GustStrength", "max"), "R": ("Rain", "sum")}
    raw = pd.concat([frame.reindex(columns=["heure", *(column for column, _ in names.values())]) for frame in frames if "heure" in frame.columns and len(frame)], ignore_index=True)
    raw["slot"] = pd.to_datetime(raw["heure"].astype(str).str.slice(0, 19), errors="coerce").dt.floor("10min")
    raw = raw.dropna(subset=["slot"])
    grouped = raw.assign(**{column: pd.to_numeric(raw[column], errors="coerce") for column, _ in names.values()}).groupby("slot")
    table = pd.DataFrame({key: getattr(grouped[column], how)() for key, (column, how) in names.items()})
    return recent(table.reindex(pd.date_range(index[0], index[-1] + pd.Timedelta(minutes=50), freq="10min"))).reindex(index)


def recent(table):
    """Pluie des dernières tranches de 10 minutes, et évolution des autres relevés ; une ligne par heure, à la fin de l'heure."""
    rain, out = table["R"].fillna(0), {}
    for lag in range(6):
        out[f"pluie-{lag}"] = np.log1p(rain.shift(lag) * 5)
    for span in (3, 6, 12, 18):
        out[f"somme{span}"], out[f"fois{span}"] = np.log1p(rain.rolling(span).sum() * 3), (rain > 0.05).rolling(span).sum()
    for name in "THPWG":
        values = table[name].ffill(limit=6)
        out.update({f"{name}-{lag}": values - values.shift(lag) for lag in (1, 2, 3, 6, 12)})
    dry = rain < 0.05
    out["sec"] = np.log1p(dry.groupby((~dry).cumsum()).cumcount())
    out = pd.DataFrame(out)
    out = out[out.index.minute == 50]
    return out.set_axis(out.index.floor("h"))


def rain_inputs(hourly, now):
    """Variables du risque de pluie des premières heures."""
    index = hourly.index
    return np.column_stack([now.to_numpy(), ten_minutes(index).to_numpy(), index.hour, index.dayofyear, essai.sun(index)[3]])


def rain_models(hourly, x, last, lead):
    """Deux arbres pour une échéance, appris sur ce qui était observé à l'heure numéro `last`."""
    import lightgbm as lgb
    rain = hourly["R"].to_numpy()
    wet = np.where(np.isnan(rain), np.nan, np.round(rain, 1) >= essai.WET)
    past = np.arange(FIRST, last - lead)
    past = past[~np.isnan(wet[past + lead + 1])]
    return [lgb.train({**RAIN_TREES, "seed": seed}, lgb.Dataset(x[past], wet[past + lead + 1]), 150) for seed in (0, 1)]


def near_rain(hourly, now, issues):
    """Risque de pluie (0 à 1) des premières échéances : émissions x NEAR_LEADS. Réappris tous les deux mois."""
    x, position, group = rain_inputs(hourly, now), hourly.index.get_indexer(issues - HOUR), (issues.month - 1) // 2
    out = np.empty((len(issues), NEAR_LEADS))
    for lead in range(NEAR_LEADS):
        for value in np.unique(group):
            mine = np.flatnonzero(group == value)
            out[mine, lead] = np.mean([model.predict(x[position[mine]]) for model in rain_models(hourly, x, position[mine[0]], lead)], axis=0)
    return out


# --- assemblage ---
def corrected(predicted, observed, issues, days, care, width):
    """Ajoute l'erreur moyenne des prévisions terminées des derniers jours, parties à une heure proche.

    `care` : plus il est grand, plus la correction est prudente."""
    errors, out = observed - predicted, predicted.copy()
    for i, issue in enumerate(issues):
        past = np.flatnonzero((issues[:i] >= issue - pd.Timedelta(days=days)) & (issues[:i] <= issue - LEADS * HOUR))
        if len(past) < 20:
            continue
        away = np.abs(issues.hour.to_numpy()[past] - issue.hour)
        near = errors[past[np.minimum(away, 24 - away) <= width]]
        out[i] += np.nansum(near, axis=0) / ((~np.isnan(near)).sum(axis=0) + care * len(near) / days)
    return out


def hot_days(ridge, mean):
    """Température : la moyenne des trois, puis peu à peu la V1.1.6 seule quand elle annonce de fortes chaleurs."""
    weight = np.clip((ridge.max(axis=1, keepdims=True) - HOT[0]) / (HOT[1] - HOT[0]), 0, 1)
    return weight * ridge + (1 - weight) * mean


def mean_direction(*angles):
    """Moyenne de directions en degrés : 350° et 10° donnent 0°."""
    return np.degrees(np.angle(sum(np.exp(1j * np.radians(np.asarray(angle, dtype=float))) for angle in angles))) % 360


def _job(job):
    """Un calcul long, dans son propre processus."""
    kind, hourly, now, issues, *rest = job
    return {"arbre": tree, "reseau": network, "pluie": near_rain}[kind](hourly, now, issues, *rest)


def replay(hourly, ridge):
    """Rejoue la V1.2.2 sur les émissions de `ridge` (la V1.1.6 rejouée) : tableau au même format, avec le risque des premières heures."""
    ridge = ridge.sort_values(["emission", "echeance"]).reset_index(drop=True)
    issues = pd.DatetimeIndex(ridge["emission"].to_numpy()[::LEADS])
    hourly = regular(hourly)
    now = state(hourly)
    keys = [*COLUMNS, *fc.WIND_COMPONENTS]
    jobs = [("reseau", hourly, now, issues, *net) for net in NETS] + [("arbre", hourly, now, issues, key) for key in keys] + [("pluie", hourly, now, issues)]
    with ProcessPoolExecutor() as pool:
        first, second, *trees, rain = pool.map(_job, jobs)
    trees, out = dict(zip(keys, trees)), {}
    for key, column in COLUMNS.items():
        own = ridge[column].to_numpy(dtype=float).reshape(-1, LEADS)
        mean = (own + trees[key] + (first[key] + second[key]) / 2) / 3
        if key in CORRECTIONS:
            seen = np.column_stack([hourly[key].reindex(issues + lead * HOUR).to_numpy() for lead in range(LEADS)])
            mean = corrected(mean, seen, issues, *CORRECTIONS[key])
        out[column] = np.round(hot_days(own, mean) if key == "T" else mean, 1)
    out["Humidity"] = np.clip(out["Humidity"], 0, 100)
    out["WindStrength"] = np.maximum(out["WindStrength"], 0)
    out["GustStrength"] = np.maximum(out["GustStrength"], out["WindStrength"])
    out[fc.WIND_ANGLE] = np.round(mean_direction(ridge[fc.WIND_ANGLE].to_numpy().reshape(-1, LEADS), np.degrees(np.arctan2(trees["U"], trees["V"])))) % 360
    chance = np.full((len(issues), LEADS), np.nan)
    chance[:, :NEAR_LEADS] = np.round(rain, 3)
    table = ridge[["emission", "echeance"]].copy()
    for column in (*COLUMNS.values(), fc.WIND_ANGLE):
        table[column] = out[column].ravel()
    return table.assign(Rain=ridge["Rain"], risque=chance.ravel())


def main():
    """Rejoue 2026 et enregistre les prévisions."""
    hourly = fc.load_hourly()
    hourly = hourly[hourly.index < pd.Timestamp("2027-01-02")]
    table = replay(hourly, pd.read_csv(RIDGE, parse_dates=["emission"]))
    table["emission"] = table["emission"].dt.strftime("%Y-%m-%d %H:%M")
    table[fc.WIND_ANGLE] = table[fc.WIND_ANGLE].astype(int)
    REPLAY.parent.mkdir(parents=True, exist_ok=True)
    table.to_csv(REPLAY, index=False, compression={"method": "gzip", "mtime": 0})
    print(f"V1.2.2 rejouée : {len(table) // LEADS} émissions")


if __name__ == "__main__":
    main()
