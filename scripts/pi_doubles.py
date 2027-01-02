"""PI V1.1.6 et PI V1.2.2 : les deux chaînes en double, en prévision immédiate. Un départ par heure, 6 h, un pas toutes les 15 min.

Mêmes départs, mêmes relevés et mêmes fichiers que la PI V1.1.1 (scripts/pi_station.py), avec la méthode de chaque version :
  PI V1.1.6   les variables de la PI V1.1.1, le soleil et la saison ; une régression par heure de départ (à une heure près) ;
              pluie en deux étapes. Réapprise à chaque départ.
  PI V1.2.2   moyenne de la PI V1.1.6, d'un arbre boosté et de 8 réseaux de neurones ; direction : sans les réseaux. Pluie : total
              de 6 h tiré des risques de 0,1, 1 et 5 mm, réparti selon le risque de chaque quart d'heure (un arbre pour les 2
              premières heures). L'arbre et les réseaux sont appris une fois, sur les relevés d'avant 2027.
Deux réglages de la V1.2.2 ne sont pas repris : le retour à la V1.1.6 par forte chaleur (il dégrade la PI sur 2026) et la
correction des erreurs récentes (1 à 3 % de gain seulement).

data/previsions/pi/v1-1-6/ et data/previsions/pi/v1-2-2/ : AAAA/MM/AAAA-MM-JJ.csv, avec en plus le risque de pluie (RainChance, %).
data/previsions/pi/comparaison.json : erreurs des trois PI, sur 2026 rejoué et en direct ; affiché par pages/pi-double.js.
Usage : python scripts/pi_doubles.py                       (départs qui manquent ; demande lightgbm)
        python scripts/pi_doubles.py --depuis 2027-01-01   (idem depuis une date)
        python scripts/pi_doubles.py --apprendre           (arbre et réseaux, à la main ; demande aussi torch)
        python scripts/pi_doubles.py --rejeu               (rejoue 2026, un quart d'heure ; demande aussi torch)
"""
import argparse
import gzip
import json
import os
from concurrent.futures import ProcessPoolExecutor

os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

import numpy as np
import pandas as pd

import essai_v12 as essai
import essai_v121 as v121
import essai_v122 as v122
import forecast as fc
import forecast_v16 as risk
import pi_station as pi

STEPS, STEP = pi.STEPS, pi.STEP
KEYS = pi.LEVELS  # T H P W U V G
FIRST = 200
NEAR = 8  # quarts d'heure dont le risque de pluie vient de l'arbre (2 h)
FOLDERS = {"v116": "v1-1-6", "v122": "v1-2-2"}
MODELS = pi.OUT / "v1-2-2" / "modeles"
RESULT = pi.OUT / "comparaison.json"
START = pd.Timestamp("2026-12-31 23:00", tz="UTC")  # 01/01/2027 à 0 h, heure de Paris
MOST = 8  # départs calculés au plus par lancement, les plus récents d'abord
BANDS = (slice(0, 4), slice(4, 12), slice(12, 24))  # 1re heure, 2 à 3 h, 4 à 6 h
LAGS = (*range(1, 25), 30, 36, 42, 47, 48, 54, 60, 66, 72)


def sun(index):
    """Lever, coucher (UTC, en heures), durée du jour (h) et sinus de la hauteur du soleil au milieu du quart d'heure qui finit à `index` (UTC)."""
    middle = index - STEP / 2
    angle = 2 * np.pi * (middle.dayofyear.to_numpy() - 1.0) / 365.25
    equation = 229.18 * (0.000075 + 0.001868 * np.cos(angle) - 0.032077 * np.sin(angle) - 0.014615 * np.cos(2 * angle) - 0.040849 * np.sin(2 * angle))
    tilt = (0.006918 - 0.399912 * np.cos(angle) + 0.070257 * np.sin(angle) - 0.006758 * np.cos(2 * angle) + 0.000907 * np.sin(2 * angle)
            - 0.002697 * np.cos(3 * angle) + 0.00148 * np.sin(3 * angle))
    latitude, noon = np.radians(essai.LATITUDE), 12 - essai.LONGITUDE / 15 - equation / 60
    half = np.degrees(np.arccos((np.sin(np.radians(-0.833)) - np.sin(latitude) * np.sin(tilt)) / (np.cos(latitude) * np.cos(tilt)))) / 15
    hour = np.radians(15 * (middle.hour + middle.minute / 60 + middle.second / 3600 - noon).to_numpy())
    height = np.sin(latitude) * np.sin(tilt) + np.cos(latitude) * np.cos(tilt) * np.cos(hour)
    return noon - half, noon + half, 2 * half, np.maximum(height, 0)


class Data:
    """Tout ce qu'il faut, une ligne par départ (heure pile, UTC)."""

    def __init__(self, table):
        table = table[table.index >= table.index[0].ceil("h")]
        self.index = index = pd.date_range(table.index[0].ceil("h"), table.index[-1].floor("h"), freq="h")
        features = pi.inputs(table)
        self.base = features.reindex(index).to_numpy()
        rolled = pd.DataFrame({key: table[key].rolling(4, min_periods=2).mean() for key in "THPWUV"} | {"G": table["G"].rolling(4, min_periods=2).max(), "R": table["R"].rolling(4, min_periods=2).sum()})
        self.hourly = rolled.reindex(index)
        filled = table.ffill(limit=4)
        self.now = filled.reindex(index)  # dernier quart d'heure
        self.target = {key: np.column_stack([table[key].shift(-step).reindex(index).to_numpy() for step in range(1, STEPS + 1)]) for key in pi.TARGETS}
        rain, recent = table["R"].fillna(0), {}
        for lag in range(4):
            recent[f"R-{lag}"] = np.log1p(5 * rain.shift(lag))
            for key in "THPWUVG":
                recent[f"{key}q{lag}"] = filled[key].shift(lag) - (filled[key].shift(lag + 1) if key in "THP" else 0)
        for span in (2, 4, 8, 12):
            recent[f"S{span}"], recent[f"F{span}"] = np.log1p(3 * rain.rolling(span).sum()), (rain > 0.05).rolling(span).sum()
        self.recent = pd.DataFrame(recent).reindex(index).astype("float32")
        self.state = pd.concat([v121.state(self.hourly), self.recent], axis=1)
        self.hours = index.hour.to_numpy()
        length = pd.date_range(index[0], periods=(len(index) + 7) * 4, freq=STEP)
        rise, fall, day, height = sun(length)
        place = np.arange(len(index))[:, None] * 4 + np.arange(STEPS + 1)
        self.rise, self.fall, self.day, self.height = rise[place], fall[place], day[place], height[place]
        self.summed = np.cumsum(self.height[:, 1:], axis=1)
        self.year = (2 * np.pi * index.dayofyear.to_numpy() / 366)

    def target_time(self, step):
        """Heure prévue (UTC) de chaque départ."""
        return self.index + step * STEP


# --- PI V1.1.6 ---
def design(d, step):
    """Variables de la V1.1.6 : V1.1.1, soleil, course du soleil, puis les mêmes multipliées par la date."""
    return np.column_stack([d.base, pi.calendar(d.target_time(step)), d.rise[:, step], d.fall[:, step], d.day[:, step], d.height[:, 0], d.height[:, step], d.summed[:, step - 1]])


def ridge_step(job):
    """Une échéance : {paramètre : valeurs} et (quantité, risque) de pluie, pour des groupes de départs [(lignes, dernière ligne connue)]."""
    d, step, groups = job
    x = design(d, step)
    known, ahead = ~np.isnan(x).any(axis=1), (step + 3) // 4  # heures à attendre avant que la cible soit observée
    out = {key: np.full(len(x), np.nan) for key in KEYS}
    amount, chance = np.full(len(x), np.nan), np.full(len(x), np.nan)
    rain = d.target["R"][:, step - 1]
    lines = np.arange(len(x))
    for mine, last in groups:
        mine = mine[known[mine]]
        if not len(mine):
            continue
        past = known & (lines <= last - ahead)
        center, width = x[past].mean(axis=0), x[past].std(axis=0)
        width[~(width > 1e-9)] = 1
        z = essai.by_season((x - center) / width, d.target_time(step))
        for hour in np.unique(d.hours[mine]):
            away = np.abs(d.hours - hour)
            near, here = past & (np.minimum(away, 24 - away) <= 1), mine[d.hours[mine] == hour]
            for key in KEYS:
                y = d.target[key][:, step - 1]
                use = near & ~np.isnan(y)
                out[key][here] = fc.ridge_predict(fc.ridge_fit(z[use], y[use]), z[here])
        amount[mine], chance[mine] = rain_steps(z, rain, past & ~np.isnan(rain), mine)
    return out, amount, chance


def rain_steps(z, rain, known, mine):
    """Pluie de la V1.1.6 : risque (régression logistique), puis quantité des quarts d'heure pluvieux."""
    wet = known & (np.round(rain, 2) >= essai.WET - 1e-6)
    weights = essai.logistic(z[known], wet[known].astype(float))
    score = weights[0] + z[mine] @ weights[1:]
    chance = 1 / (1 + np.exp(-np.clip(score, -500, 500)))
    limit = np.quantile(weights[0] + z[known] @ weights[1:], 1 - wet.sum() / known.sum())
    matrix = np.column_stack([np.ones(wet.sum()), z[wet]])
    ridge = essai.RAIN_RIDGE * np.eye(matrix.shape[1])
    ridge[0, 0] = 0
    slopes = np.linalg.solve(matrix.T @ matrix + ridge, matrix.T @ rain[wet])
    quantity = np.maximum(slopes[0] + z[mine] @ slopes[1:], essai.WET)
    return np.where(score >= limit, np.maximum(chance * quantity, 0), 0), chance


def ridge_all(d, groups, pool):
    """PI V1.1.6 : {paramètre : départs x échéances}, avec R et chance."""
    parts = list(pool.map(ridge_step, [(d, step, groups) for step in range(1, STEPS + 1)]))
    out = {key: np.column_stack([part[0][key] for part in parts]) for key in KEYS}
    out["R"], out["chance"] = (np.column_stack([part[k] for part in parts]) for k in (1, 2))
    return clean(out)


def clean(out):
    """Bornes physiques."""
    out["H"], out["W"] = np.clip(out["H"], 0, 100), np.maximum(out["W"], 0)
    out["G"] = np.maximum(out["G"], out["W"])
    return out


# --- arbre ---
def tree_rows(d, lines, key):
    """Exemples de l'arbre, échéance après échéance."""
    current, state, xs = d.now[key].to_numpy()[lines], d.state.to_numpy()[lines], []
    local = pi.calendar(d.index)
    values = np.concatenate([np.full(72, np.nan), d.hourly[key].ffill(limit=6).to_numpy()])
    for step in range(1, STEPS + 1):
        ahead = (step + 3) // 4
        days = [values[72 + lines + ahead - 24 * k] for k in (1, 2, 3)]
        xs.append(np.column_stack([state, np.full(len(lines), step), local[lines], d.year[lines], d.height[lines, step], d.summed[lines, step - 1], d.height[lines, 0], d.day[lines, 0],
                                   days[0] - current, days[1] - current, days[0] - days[1], sum(days) / 3 - current]).astype("float32"))
    return np.concatenate(xs), np.tile(current, STEPS)


def tree_fit(d, key, last):
    """Arbre d'un paramètre, appris sur ce qui était observé au départ numéro `last` : écart au dernier quart d'heure (valeur pour U et V)."""
    import lightgbm as lgb
    lines = np.arange(FIRST, last - 6, 2)
    x, start = tree_rows(d, lines, key)
    y = d.target[key][lines].T.ravel() - (0 if key in "UV" else start)
    good = ~np.isnan(y)
    return lgb.train(v121.TREES, lgb.Dataset(x[good], y[good]), 200 if key in "UV" else 300).model_to_string()


def tree_predict(text, d, lines, key):
    """Applique un arbre : départs x échéances."""
    import lightgbm as lgb
    x, start = tree_rows(d, lines, key)
    return (lgb.Booster(model_str=text).predict(x, num_threads=1) + (0 if key in "UV" else start)).reshape(STEPS, -1).T


def near_rows(d, lines):
    """Variables du risque de pluie des deux premières heures."""
    return np.column_stack([d.state.to_numpy()[lines], pi.calendar(d.index)[lines], d.height[lines, 0]])


def near_predict(texts, d, lines):
    """Risque de pluie (0 à 1) d'un quart d'heure : moyenne de ses deux arbres."""
    import lightgbm as lgb
    x = near_rows(d, lines)
    return np.mean([lgb.Booster(model_str=text).predict(x, num_threads=1) for text in texts], axis=0)


def near_fit(d, step, last):
    """Deux arbres pour le risque de pluie d'un quart d'heure."""
    import lightgbm as lgb
    lines = np.arange(FIRST, last - 2)
    rain = d.target["R"][lines, step - 1]
    good = ~np.isnan(rain)
    data = near_rows(d, lines[good])
    return [lgb.train({**v121.RAIN_TREES, "seed": seed}, lgb.Dataset(data, (rain[good] > 0.05).astype(float)), 150).model_to_string() for seed in (0, 1)]


# --- réseau ---
NET_KEYS = "THPWG"


def sequence(d, lines):
    """Variables du réseau : 72 dernières heures, derniers quarts d'heure, date, heure et soleil à venir."""
    f = d.hourly.ffill(limit=6)
    f = {**{k: f[k].to_numpy() for k in "THPWUVG"}, "D": v121.dew_point(f["T"], f["H"]).to_numpy(), "R": np.log1p(f["R"].fillna(0)).to_numpy()}
    columns = [f[k][lines - lag] - f[k][lines] for k in "TDHP" for lag in LAGS] + [f[k][lines - lag] for k in "WUVGR" for lag in (*range(13), 15, 18, 21, 24)]
    columns += [f[k][lines] for k in "TDHP"] + [d.state[k].to_numpy()[lines] for k in ("T7j", "Tmean72", "Dmean72", "R72", "sec", "ecart")]
    clock, day = 2 * np.pi * (d.index.hour.to_numpy()[lines]) / 24, d.year[lines]
    columns += [np.sin(clock), np.cos(clock), np.sin(2 * clock), np.cos(2 * clock), np.sin(day), np.cos(day), np.sin(clock) * np.sin(day), np.sin(clock) * np.cos(day), np.cos(clock) * np.sin(day), np.cos(clock) * np.cos(day)]
    columns += [d.height[lines, step] for step in range(0, STEPS + 1, 4)]
    return np.column_stack([*columns, d.recent.to_numpy()[lines]]).astype("float32")


def net_fit(d, last, seed, drop, decay):
    """Un réseau appris sur ce qui était observé au départ numéro `last`."""
    lines = np.arange(FIRST, last - 6)
    x = sequence(d, lines)
    y = np.stack([d.target[k][lines] - d.now[k].to_numpy()[lines][:, None] for k in NET_KEYS], axis=1).astype("float32")
    good = ~np.isnan(x).any(axis=1) & ~np.isnan(y).all(axis=(1, 2))
    return v121.train_network(x[good], y[good], seed, drop, decay)


def net_predict(networks, d, lines):
    """Moyenne des réseaux : {paramètre : départs x échéances}."""
    x = sequence(d, lines)
    found = np.mean([v121.apply_network(w, x) for w in networks], axis=0)
    return {k: found[:, i] + d.now[k].to_numpy()[lines][:, None] for i, k in enumerate(NET_KEYS)}


# --- pluie de la PI V1.2.2 : total sur 6 h ---
def rain_total(d, lines, last):
    """Pluie des 6 h (mm) de chaque départ : risques de 0,1, 1 et 5 mm, puis pluie moyenne de chaque cas, comme la V1.2.2 le fait sur 24 h."""
    x, total = design(d, STEPS // 2), d.target["R"].sum(axis=1)
    known = ~np.isnan(x).any(axis=1)
    past = known & ~np.isnan(total) & (np.arange(len(x)) <= last - 6)
    center, width = x[past].mean(axis=0), x[past].std(axis=0)
    width[~(width > 1e-9)] = 1
    z = np.clip((x - center) / width, -5, 5)
    chance, before = np.full((len(lines), 3), np.nan), np.empty((past.sum(), 3))
    for k, limit in enumerate(v122.LIMITS):
        weights = essai.logistic(z[past], (total[past] >= limit).astype(float), risk.PENALTY)
        chance[:, k], before[:, k] = (1 / (1 + np.exp(-np.clip(weights[0] + part @ weights[1:], -500, 500))) for part in (z[lines], z[past]))
    return v122.amounts(np.minimum.accumulate(chance, axis=1), np.minimum.accumulate(before, axis=1), total[past])[0]


def rain_spread(total, chance):
    """Répartit le total de chaque départ entre ses quarts d'heure, en proportion du risque de pluie."""
    chance = np.maximum(chance, 1e-6)
    return total[:, None] * chance / chance.sum(axis=1, keepdims=True)


# --- assemblage de la PI V1.2.2 ---
def mean(ridge, trees, networks, near, total):
    """Moyenne des trois méthodes : {paramètre : départs x échéances}. near : risque des premiers quarts d'heure ; total : pluie des 6 h."""
    out = {key: (ridge[key] + trees[key] + networks[key]) / 3 for key in NET_KEYS} | {key: (ridge[key] + trees[key]) / 2 for key in "UV"}
    out["chance"] = np.column_stack([near, ridge["chance"][:, NEAR:]])
    out["R"] = rain_spread(total, out["chance"])
    return clean(out)


def fit_job(job):
    """Apprend un modèle dans son propre processus."""
    kind, *rest = job
    return {"arbre": tree_fit, "pluie": near_fit, "reseau": net_fit}[kind](*rest)


def fit_all(d, last, pool):
    """Tous les modèles de la PI V1.2.2, appris sur ce qui était observé au départ numéro `last`."""
    nets = [(seed, *net) for net in v121.NETS for seed in range(4)]
    jobs = [("arbre", d, key, last) for key in KEYS] + [("pluie", d, step, last) for step in range(1, NEAR + 1)] + [("reseau", d, last, *net) for net in nets]
    found = list(pool.map(fit_job, jobs))
    return {"arbres": dict(zip(KEYS, found)), "pluie": found[len(KEYS):len(KEYS) + NEAR], "reseaux": found[len(KEYS) + NEAR:]}


def apply_all(models, d, lines, ridge):
    """PI V1.2.2 des départs `lines` ; ridge : leur PI V1.1.6."""
    trees = {key: tree_predict(text, d, lines, key) for key, text in models["arbres"].items()}
    near = np.column_stack([near_predict(texts, d, lines) for texts in models["pluie"]])
    return mean(ridge, trees, net_predict(models["reseaux"], d, lines), near, rain_total(d, lines, lines[0]))


def store(models):
    """Enregistre les modèles, comme scripts/forecast_v121.py."""
    MODELS.mkdir(parents=True, exist_ok=True)
    texts = {f"arbre-{key}": text for key, text in models["arbres"].items()} | {f"pluie-{step}-{k}": text for step, pair in enumerate(models["pluie"]) for k, text in enumerate(pair)}
    for name, text in texts.items():
        (MODELS / f"{name}.txt.gz").write_bytes(gzip.compress(text.encode(), mtime=0))
    np.savez_compressed(MODELS / "reseaux.npz", **{f"{k}/{name}": value.astype("float16" if name.startswith(("deep", "direct")) else "float32") for k, weights in enumerate(models["reseaux"]) for name, value in weights.items()})


def stored():
    """Relit les modèles enregistrés."""
    def text(name):
        return gzip.decompress((MODELS / f"{name}.txt.gz").read_bytes()).decode()
    with np.load(MODELS / "reseaux.npz") as file:
        networks = [{} for _ in range(4 * len(v121.NETS))]
        for name in file.files:
            k, part = name.split("/")
            networks[int(k)][part] = file[name].astype("float32")
    return {"arbres": {key: text(f"arbre-{key}") for key in KEYS}, "pluie": [[text(f"pluie-{step}-{k}") for k in (0, 1)] for step in range(NEAR)], "reseaux": networks}


def forecast(table, issue, models, now, pool=None):
    """Les deux PI d'un départ : {"v116": 25 lignes, "v122": 25 lignes}, ou None si des relevés manquent. Rien après le départ n'est lu."""
    if issue >= table.index[-1]:
        return None
    past = table[table.index <= issue]
    d = Data(past)
    line = np.array([len(d.index) - 1])
    if np.isnan(d.base[line]).any() or past.iloc[-1][["T", "P", "W"]].isna().any():
        return None
    ridge = {key: value[line] for key, value in ridge_all(d, [(line, line[0])], pool).items()}
    features, out = pi.inputs(past.iloc[-4 * 30:]), {}
    for name, found in (("v116", ridge), ("v122", apply_all(models, d, line, ridge))):
        out[name] = pi.lines_of(past, features, issue, found, now)
        out[name].insert(len(out[name].columns) - 1, "RainChance", np.round(100 * np.concatenate([[float(past["R"].iloc[-1] > 0.05)], found["chance"][0]])).astype(int))
    return out


# --- comparaison des trois PI ---
def scores(found, truth):
    """Erreurs (RMSE) par paramètre et par tranche d'échéances, sur les mêmes valeurs. found : {version : {paramètre : départs x 24}}."""
    result = {}
    for key, column in pi.COLUMNS.items():
        used = {name: values[key] for name, values in found.items()}
        known = np.all([~np.isnan(values) for values in (truth[key], *used.values())], axis=0)
        if not known.any():
            continue
        result[column] = {name: [round(float(np.sqrt(np.mean((values - truth[key])[:, band][known[:, band]] ** 2))), 3) if known[:, band].any() else None for band in BANDS] for name, values in used.items()}
    return result


def persistence(features, issues):
    """« Rien ne change » : le dernier quart d'heure observé, pour toutes les échéances."""
    now = features.reindex(issues)
    return {key: np.repeat((np.expm1(now["R"]) if key == "R" else now[key]).to_numpy()[:, None], STEPS, axis=1) for key in pi.COLUMNS}


def truth_of(table, issues):
    """Valeurs observées : {paramètre : départs x 24}."""
    return {key: np.column_stack([table[key].reindex(issues + step * STEP).to_numpy() for step in range(1, STEPS + 1)]) for key in pi.COLUMNS}


def read_all(folder):
    """Toutes les prévisions en direct d'une chaîne : {départ : tableau}."""
    files = sorted((pi.OUT / folder).glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))
    return dict(list(pd.concat([pd.read_csv(path) for path in files]).groupby("depart"))) if files else {}


def live_scores(table, features):
    """Erreurs en direct depuis le 01/01/2027, sur les départs que les trois PI ont en commun."""
    chains = {name: read_all(folder) for name, folder in (("v111", ""), *FOLDERS.items())}
    names = sorted(set.intersection(*(set(chain) for chain in chains.values())))
    issues = pd.DatetimeIndex([pd.Timestamp(f"{name[:10]} {name[11:13]}:00", tz="UTC") for name in names])
    if not len(issues):
        return None
    found = {name: {key: np.stack([chain[issue][column].to_numpy(dtype=float)[1:] for issue in names]) for key, column in pi.COLUMNS.items()} for name, chain in chains.items()}
    found["persistance"] = persistence(features, issues)
    return {"departs": len(names), "debut": names[0], "fin": names[-1], "scores": scores(found, truth_of(table, issues))}


def update(part, value):
    """Remplace une partie de la comparaison (« rejeu » ou « direct »)."""
    content = json.loads(RESULT.read_text()) if RESULT.exists() else {}
    content[part] = value
    RESULT.write_text(json.dumps(content, separators=(",", ":"), allow_nan=False))


def replay(year=2026):
    """Rejoue une année, un départ par heure : régressions réapprises chaque mois, arbre et réseaux tous les trois mois, sur le passé seulement."""
    table = pi.load()
    table = table[table.index <= pd.Timestamp(f"{year}-12-31 23:00", tz="UTC")]
    d, features = Data(table), pi.inputs(table)
    lines = np.flatnonzero(d.index.year == year)
    months = d.index.month.to_numpy()[lines]
    groups = [(lines[months == month], lines[months == month][0]) for month in np.unique(months)]
    with ProcessPoolExecutor() as pool:
        ridge = ridge_all(d, groups, pool)
        parts = []
        for quarter in range(4):
            mine = lines[(months - 1) // 3 == quarter]
            models = fit_all(d, mine[0], pool)
            trees = {key: tree_predict(text, d, mine, key) for key, text in models["arbres"].items()}
            near = np.column_stack([near_predict(texts, d, mine) for texts in models["pluie"]])
            total = np.concatenate([rain_total(d, group, last) for group, last in groups if group[0] in mine])
            parts.append(mean({key: value[mine] for key, value in ridge.items()}, trees, net_predict(models["reseaux"], d, mine), near, total))
    first = [pi.predict(pi.learn(table, features, d.index[last]), features, d.index[group]) for group, last in groups]
    found = {"v111": {key: np.concatenate([part[key] for part in first]) for key in pi.COLUMNS}, "v116": {key: ridge[key][lines] for key in pi.COLUMNS},
             "v122": {key: np.concatenate([part[key] for part in parts]) for key in pi.COLUMNS}, "persistance": persistence(features, d.index[lines])}
    truth = {key: d.target[key][lines] for key in pi.COLUMNS}
    late = months > 6
    half = scores({name: {key: value[late] for key, value in values.items()} for name, values in found.items()}, {key: value[late] for key, value in truth.items()})
    update("rejeu", {"annee": year, "departs": len(lines), "scores": scores(found, truth), "fin": half})


def main():
    """Calcule les départs qui manquent, puis met à jour la comparaison."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--depuis", help="première date à calculer (AAAA-MM-JJ)")
    parser.add_argument("--apprendre", action="store_true", help="apprend l'arbre et les réseaux")
    parser.add_argument("--rejeu", action="store_true", help="rejoue 2026")
    args = parser.parse_args()
    if args.rejeu:
        replay()
        return
    with ProcessPoolExecutor() as pool:
        if args.apprendre:
            table = pi.load()
            d = Data(table[table.index <= START])
            store(fit_all(d, len(d.index) - 1, pool))
        now = pd.Timestamp.now("UTC")
        since = pd.Timestamp(args.depuis, tz="UTC") if args.depuis else None
        lists = {name: pi.missing(now, since, folder) for name, folder in FOLDERS.items()}
        wanted = sorted(set().union(*lists.values()), reverse=True)[:None if args.depuis else MOST]
        if not wanted:
            return
        table, models, done = pi.load(), stored(), 0
        for issue in wanted:
            found = forecast(table, issue, models, now, pool)
            for name in FOLDERS if found else ():
                if issue in lists[name]:
                    pi.save(found[name], issue, FOLDERS[name])
            done += bool(found)
            print(f"{issue:%d/%m %H} UTC : {'calculé' if found else 'relevés absents'}", flush=True)
    if done:  # sinon, rien de nouveau à enregistrer
        update("direct", live_scores(table, pi.inputs(table)))


if __name__ == "__main__":
    main()
