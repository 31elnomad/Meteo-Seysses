"""PI V1.1.1 : prévision immédiate de la station. Un départ par heure, 6 h d'échéance, un pas toutes les 15 min.

Même méthode que l'oper, la V1.1.1 (scripts/forecast.py) : une régression ridge par paramètre et par échéance, réapprise à chaque
départ sur tous les relevés antérieurs. Seuls les relevés de la station servent. Ce qui change : les relevés sont groupés par
15 min et non par heure, et quelques variables décrivent la dernière heure (évolution, vent moyen, pluie).

Un quart d'heure porte l'heure de sa fin : 7 h 15 = relevés de 7 h 00 à 7 h 15. Température, humidité, pression, vent et
direction sont des moyennes sur ces 15 min, les rafales un maximum, la pluie un cumul, comme dans AROME-PI. Le premier
point, à l'heure du départ, est le dernier quart d'heure observé.

data/previsions/pi/AAAA/MM/AAAA-MM-JJ.csv : tous les départs d'une journée UTC. « depart » est l'heure de départ (UTC), « heure »
l'heure de Paris, « calcul » le moment où la prévision a été écrite. Un départ attend que son dernier quart d'heure soit
complet ; manqué depuis moins de 24 h, il est rattrapé, avec les seuls relevés d'avant son heure.
Usage : python scripts/pi_station.py                       (départs des dernières 24 h qui manquent)
        python scripts/pi_station.py --depuis 2027-01-01   (idem depuis une date)
        python scripts/pi_station.py --rejeu               (rejoue 2026 et affiche les erreurs)
"""
import sys

import numpy as np
import pandas as pd

import forecast as fc

OUT = fc.OUT / "pi"
STEP, STEPS = pd.Timedelta(minutes=15), 24  # 6 h
HOUR = 4  # quarts d'heure par heure
CATCH_UP = 24  # h
PARIS = "Europe/Paris"
LEVELS = ["T", "H", "P", "W", "U", "V", "G"]
TARGETS = [*LEVELS, "R"]
COLUMNS = {"T": "Temperature", "H": "Humidity", "P": "Pressure", "W": "WindStrength", "G": "GustStrength", "R": "Rain"}


def read(path):
    """Relevés d'une journée, avec leur heure en UTC (les anciens fichiers n'indiquent que l'heure de Paris)."""
    try:
        table = pd.read_csv(path).rename(columns=fc.LEGACY)
    except (pd.errors.EmptyDataError, pd.errors.ParserError):
        return None
    if "heure" not in table.columns or table.empty:
        return None
    text = table["heure"].astype(str)
    if text.str.len().max() > 19:
        table["time"] = pd.to_datetime(text, utc=True, errors="coerce")
    else:
        table["time"] = pd.to_datetime(text, errors="coerce").dt.tz_localize(PARIS, ambiguous="NaT", nonexistent="NaT").dt.tz_convert("UTC")
    return table.reindex(columns=["time", *COLUMNS.values(), fc.WIND_ANGLE])


def quarters(raw):
    """Relevés -> un quart d'heure par ligne, à l'heure de sa fin (UTC)."""
    raw = raw.dropna(subset=["time"]).copy()
    for column in COLUMNS.values():
        raw[column] = pd.to_numeric(raw[column], errors="coerce")
    angle = raw[fc.WIND_ANGLE].map({name: i * np.pi / 8 for i, name in enumerate(fc.DIRECTIONS)})
    raw["u"], raw["v"] = raw["WindStrength"] * np.sin(angle), raw["WindStrength"] * np.cos(angle)
    grouped = raw.groupby(raw["time"].dt.ceil("15min"))
    table = pd.DataFrame({**{key: grouped[COLUMNS[key]].mean() for key in "THPW"}, "U": grouped["u"].mean(), "V": grouped["v"].mean(),
                          "G": grouped["GustStrength"].max(), "R": grouped["Rain"].sum(min_count=1)})
    return table.reindex(pd.date_range(table.index[0], table.index[-1], freq=STEP))


def load():
    """Tous les relevés de la station, par quart d'heure."""
    frames = [read(path) for path in sorted(fc.DATA.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))]
    return quarters(pd.concat([frame for frame in frames if frame is not None], ignore_index=True))


def inputs(table):
    """Variables explicatives : celles de la V1.1.1, plus l'évolution de la dernière heure. Trous de moins d'une heure : dernière valeur."""
    f = table.ffill(limit=HOUR)
    out = {name: f[name] for name in LEVELS}
    rain = table["R"].fillna(0)
    for hours in (1, 3, 6, 24):
        out[f"T-{hours}"] = f["T"].shift(hours * HOUR)
    for hours in (3, 6, 24):
        out[f"dP{hours}"] = f["P"] - f["P"].shift(hours * HOUR)
    out["Tmean24"] = f["T"].rolling(24 * HOUR, min_periods=18 * HOUR).mean()
    for name, span in (("R", 1), ("R1", HOUR), ("R3", 3 * HOUR), ("R24", 24 * HOUR)):
        out[name] = np.log1p(rain.rolling(span, min_periods=1).sum())
    out["T-q"], out["T-2q"] = f["T"].shift(1), f["T"].shift(2)
    out["H-1"], out["dP1"] = f["H"].shift(HOUR), f["P"] - f["P"].shift(HOUR)
    for name in "WUV":
        out[f"{name}1h"] = f[name].rolling(HOUR, min_periods=2).mean()
    out["G1h"] = f["G"].rolling(HOUR, min_periods=2).max()
    return pd.DataFrame(out)


def calendar(index):
    """Heure (de Paris) et saison, en sinus et cosinus."""
    local = index.tz_convert(PARIS)
    hour, year = 2 * np.pi * (local.hour + local.minute / 60).to_numpy() / 24, 2 * np.pi * local.dayofyear.to_numpy() / 366
    return np.column_stack([np.sin(hour), np.cos(hour), np.sin(year), np.cos(year)])


def learn(table, features, issue):
    """Une régression par échéance, apprise sur ce qui était observé au départ. Renvoie [(moyenne, écart-type, poids)]."""
    keep = table.index <= issue
    x, y = features.to_numpy()[keep], table[TARGETS].to_numpy(copy=True)[keep]
    y[:, -1] = np.log1p(y[:, -1])  # pluie : logarithme, comme la V1.1.1
    index, models = table.index[keep], []
    known_x, known_y = ~np.isnan(x).any(axis=1), ~np.isnan(y).any(axis=1)
    for step in range(1, STEPS + 1):
        start = np.flatnonzero(known_x[:-step] & known_y[step:])
        models.append(fc.ridge_fit(np.column_stack([x[start], calendar(index[start] + step * STEP)]), y[start + step]))
    return models


def predict(models, features, issues):
    """Prévisions : {paramètre : départs x échéances (1 à 24 quarts d'heure)}."""
    now = features.reindex(issues).to_numpy()
    found = np.stack([fc.ridge_predict(model, np.column_stack([now, calendar(issues + step * STEP)])) for step, model in enumerate(models, 1)], axis=1)
    out = {key: found[:, :, k] for k, key in enumerate(TARGETS)}
    out["R"] = np.maximum(np.expm1(out["R"]), 0)
    out["H"], out["W"] = np.clip(out["H"], 0, 100), np.maximum(out["W"], 0)
    out["G"] = np.maximum(out["G"], out["W"])
    return out


def path_of(issue, folder=""):
    """Fichier de la journée (UTC) d'un départ ; `folder` : dossier d'une chaîne en double (scripts/pi_doubles.py)."""
    return OUT / folder / f"{issue:%Y}" / f"{issue:%m}" / f"{issue:%Y-%m-%d}.csv"


def name_of(issue):
    """Nom d'un départ dans la colonne « depart » : « 2027-01-02 05Z »."""
    return f"{issue:%Y-%m-%d %H}Z"


def ready(table, features, issue):
    """Les relevés du départ sont-ils tous là, dernier quart d'heure complet compris ?"""
    return not (issue >= table.index[-1] or features.reindex([issue]).isna().any(axis=None) or table.loc[[issue], ["T", "P", "W"]].isna().any(axis=None))


def forecast(table, features, issue, now):
    """Les 25 lignes d'un départ, ou None si des relevés manquent."""
    if not ready(table, features, issue):
        return None
    return lines_of(table, features, issue, predict(learn(table, features, issue), features, pd.DatetimeIndex([issue])), now)


def lines_of(table, features, issue, found, now):
    """Met une prévision au format des fichiers. found : {paramètre : 1 x 24 quarts d'heure} ; la 1re ligne est observée."""
    first = table.loc[issue].fillna(features.loc[issue, LEVELS]).fillna(0)
    values = {key: np.concatenate([[first[key]], found[key][0]]) for key in TARGETS}
    times = pd.date_range(issue, periods=STEPS + 1, freq=STEP)
    out = pd.DataFrame({"depart": name_of(issue), "heure": times.tz_convert(PARIS).strftime("%Y-%m-%d %H:%M")})
    for key, digits in (("T", 1), ("H", 0), ("P", 1), ("W", 1), ("G", 1), ("R", 2)):
        out[COLUMNS[key]] = np.round(values[key], digits)
    out[fc.WIND_ANGLE] = np.round(np.degrees(np.arctan2(values["U"], values["V"]))).astype(int) % 360
    out["calcul"] = now.tz_convert(PARIS).strftime("%Y-%m-%d %H:%M")
    return out


def save(out, issue, folder=""):
    """Ajoute un départ au fichier de sa journée."""
    path = path_of(issue, folder)
    path.parent.mkdir(parents=True, exist_ok=True)
    known = [pd.read_csv(path)] if path.exists() else []
    pd.concat([*known, out]).sort_values("depart", kind="stable").to_csv(path, index=False)


def missing(now, since=None, folder=""):
    """Départs qui n'ont pas encore de prévision : ceux des dernières 24 h, ou depuis une date."""
    issues = pd.date_range(since or now.floor("h") - pd.Timedelta(hours=CATCH_UP), now.floor("h"), freq="h")
    done = {name for path in {path_of(issue, folder) for issue in issues} if path.exists() for name in pd.read_csv(path)["depart"]}
    return [issue for issue in issues if name_of(issue) not in done]


def replay(year=2026):
    """Rejoue une année : chaque mois est prévu avec ce qui était connu le 1er. Affiche l'erreur (RMSE) face à la persistance."""
    table = load()
    features, months = inputs(table), pd.date_range(f"{year}-01-01", periods=12, freq="MS", tz="UTC")
    errors = {key: [] for key in COLUMNS}
    for month in months:
        issues = pd.date_range(month, month + pd.offsets.MonthBegin(1), freq="h", inclusive="left")
        found = predict(learn(table, features, month), features, issues)
        for key in COLUMNS:
            truth = np.stack([table[key].reindex(issues + step * STEP) for step in range(1, STEPS + 1)], axis=1)
            same = np.expm1(features["R"]) if key == "R" else features[key]
            errors[key].append(np.stack([found[key] - truth, same.reindex(issues).to_numpy()[:, None] - truth]))
    print("échéances : 1re heure | 2 à 3 h | 4 à 6 h ; PI, puis persistance")
    for key, parts in errors.items():
        both = np.concatenate(parts, axis=1)
        both[:, np.isnan(both).any(axis=0)] = np.nan
        print(f"{COLUMNS[key]:13}", *(f"{np.sqrt(np.nanmean(both[k][:, span] ** 2)):7.2f}" for span in (slice(0, 4), slice(4, 12), slice(12, 24)) for k in (0, 1)))


def main():
    """Calcule les départs qui manquent."""
    if "--rejeu" in sys.argv:
        replay()
        return
    now = pd.Timestamp.now("UTC")
    wanted = missing(now, pd.Timestamp(sys.argv[2], tz="UTC") if "--depuis" in sys.argv else None)
    if not wanted:
        return
    table = load()
    features = inputs(table)
    for issue in wanted:
        out = forecast(table, features, issue, now)
        if out is not None:
            save(out, issue)
        print(f"{issue:%d/%m %H} UTC : {'relevés absents' if out is None else 'calculé'}", flush=True)


if __name__ == "__main__":
    main()
