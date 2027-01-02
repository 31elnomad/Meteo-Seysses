"""Prévision V1.3.1, 3e chaîne en double : la V1.1.1, avec les METAR à moins de 300 km, les nuages et le temps qu'il fera.

Même calcul que la V1.1.1 (scripts/forecast.py) : une régression ridge par paramètre et par échéance, de H à H+24 h. Ce qui change :
  - aux relevés de la station s'ajoutent, pour une trentaine d'aérodromes, le dernier METAR et son évolution. Leurs poids sont bien
    plus pénalisés que ceux de la station : il y en a 20 fois plus, et sans cela la pluie serait moins bonne après 9 h ;
  - trois grandeurs de plus : couverture nuageuse (octas) et nuages d'averses ou d'orage (CB, TCU) à Blagnac, à 15 km, et risque d'avoir
    0,1 mm ou plus dans l'heure à Seysses ;
  - un temps par heure, tiré de ces trois grandeurs. Les limites sont celles qui annoncent chaque temps aussi souvent qu'il s'est
    produit dans le passé. Un CB ou un TCU donne rarement un orage (10 % des heures, contre 0,3 % pour les orages) : on annonce
    donc des averses. Les METAR ne voient pas les nuages élevés : « dégagé » peut cacher un voile.
Les METAR utilisés ont 30 min ou plus à l'heure d'émission : ils sont donc toujours arrivés. Les poids sont réappris une fois par
mois (apprendre-v131.yml) et enregistrés dans data/previsions/v1-3-1/modele.npz.

Usage : python scripts/forecast_v131.py                       (départs des dernières 24 h qui manquent)
        python scripts/forecast_v131.py --depuis 2027-01-01   (idem depuis une date ; les METAR doivent être dans le dépôt)
        python scripts/forecast_v131.py --apprendre ARCHIVE   (ARCHIVE : dossier des metar-AAAA.csv.gz de la release archive-metar)
        python scripts/forecast_v131.py --rejeu ARCHIVE       (rejoue 2026 : data/previsions/essai-v1-3-1.json)
"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

import forecast as fc
import metar

FOLDER = fc.OUT / "v1-3-1"
MODEL, LATEST, RESULT = FOLDER / "modele.npz", FOLDER / "derniere.json", fc.OUT / "essai-v1-3-1.json"
AIRPORT = "LFBO"  # Blagnac : référence pour les nuages
AGE = pd.Timedelta(minutes=30)  # âge minimal des METAR à l'émission
OLD = pd.Timedelta(hours=2)  # au-delà, un METAR n'est plus utilisé
COMPLETE = 0.9  # part des heures qu'un aérodrome doit couvrir pour servir
PENALTY = 10000.0  # pénalité des METAR ; celle de la station reste fc.RIDGE
CALENDAR = 4
LEVELS = ["T", "D", "P", "U", "V", "G", "R", "N", "CB"]
CHANGES = [(name, hours) for name in ("T", "P") for hours in (1, 3, 24)]
OCTAS = {"FEW": 2, "SCT": 4, "BKN": 6.5, "OVC": 8, "VV": 8}
LOW = 65  # centaines de pieds (2000 m) : nuages bas
OWN = ["T", "H", "P", "W", "U", "V", "G", "R"]
TARGETS = [*OWN, "wet", "cover", "storm"]
SKY = {"cover": (3, 6)}  # octas : nuageux à partir de 3, couvert à partir de 6
WET = 0.1  # mm
LIMITS = (0.1, 1, 5)  # mm sur 24 h : seuils des risques qui servent aux scénarios (scripts/membres_v131.py)
REPLAY = FOLDER / "rejeu-2026.csv.gz"  # prévisions rejouées : donnent les erreurs passées des scénarios


# --- METAR ---
def cover(text, low=False):
    """Couverture (octas) de la couche la plus épaisse ; `low` : seulement au-dessous de 2000 m."""
    found = 0
    for word in text.split():
        kind = next((kind for kind in OCTAS if word.startswith(kind)), None)
        height = word[len(kind):len(kind) + 3] if kind else ""
        if kind and (not low or kind == "VV" or (height.isdigit() and int(height) <= LOW)):
            found = max(found, OCTAS[kind])
    return found


def messages(tables):
    """METAR lus dans les fichiers -> une ligne par message, en nombres."""
    table = pd.concat(tables, ignore_index=True).drop_duplicates(["time", "station"], keep="last")
    weather, clouds = table["Weather"].fillna(""), table["Clouds"].fillna("")
    strength = pd.to_numeric(table["WindStrength"])
    angle = np.radians(pd.to_numeric(table["WindAngle"], errors="coerce"))
    calm = table["WindAngle"].eq("VRB") | strength.eq(0)  # sans direction : aucune composante
    rain = weather.str.contains("RA|DZ|SN|GR|GS|UP|PL") & ~weather.str.fullmatch(r"VC\w+")
    amount = np.where(weather.str.contains("+", regex=False), 3, np.where(weather.str.contains("-", regex=False), 1, 2))
    known, kinds = clouds != "", clouds.unique()
    out = pd.DataFrame({
        "time": pd.to_datetime(table["time"].str.rstrip("Z"), utc=True), "station": table["station"],
        "T": pd.to_numeric(table["Temperature"]), "D": pd.to_numeric(table["DewPoint"]), "P": pd.to_numeric(table["Pressure"]),
        "U": np.where(calm, 0, strength * np.sin(angle)), "V": np.where(calm, 0, strength * np.cos(angle)),
        "G": pd.to_numeric(table["GustStrength"]).fillna(strength), "R": np.where(rain, amount, 0).astype(float),
        "N": clouds.map({text: cover(text, low=True) for text in kinds}).where(known), "CB": clouds.str.contains("CB|TCU").astype(float),
        "all": clouds.map({text: cover(text) for text in kinds}).where(known)})
    return out.sort_values("time").set_index("time")


def read_files(days=None, archive=None):
    """Fichiers de METAR : ceux du dépôt (les derniers `days` jours, ou tous), et l'archive."""
    paths = sorted(metar.OUT.glob("*/*/*.csv"))
    paths = [*(sorted(Path(archive).glob("metar-*.csv.gz")) if archive else []), *(paths[-days:] if days else paths)]
    return [pd.read_csv(path, dtype=str, usecols=lambda name: name != "raw") for path in paths]


def moments(issues):
    """Heures d'émission (Paris) -> dernier instant des METAR utilisés (UTC)."""
    return (pd.DatetimeIndex(issues) - AGE).tz_localize("Europe/Paris", ambiguous=True, nonexistent="shift_forward").tz_convert("UTC")


def latest(one, when):
    """Dernier message d'un aérodrome à chaque instant demandé ; une valeur absente est reprise des deux messages précédents."""
    return one.ffill(limit=2).reindex(when, method="ffill", tolerance=OLD)


def airports(table, when, stations):
    """Variables tirées des METAR : {aérodrome : dernier message et évolutions}, un instant par ligne."""
    out = {}
    for station in stations:
        one = table.loc[table["station"] == station, LEVELS]
        one = one[~one.index.duplicated(keep="last")]
        now = latest(one, when)
        for name, hours in CHANGES:
            now[f"d{hours}{name}"] = now[name].to_numpy() - latest(one[[name]], when - pd.Timedelta(hours=hours))[name].to_numpy()
        out[station] = now.set_axis(range(len(when)))
    return pd.concat(out, axis=1).to_numpy(dtype=float)


def sky(table, hours):
    """Nuages observés à Blagnac à chaque heure (Paris) : couverture et nuages d'orage."""
    one = table.loc[table["station"] == AIRPORT, ["all", "CB"]]
    when = pd.DatetimeIndex(hours).tz_localize("Europe/Paris", ambiguous=True, nonexistent="shift_forward").tz_convert("UTC")
    found = one[~one.index.duplicated(keep="last")].reindex(when)
    return found["all"].to_numpy(), found["CB"].where(found["all"].notna()).to_numpy()


# --- apprentissage ---
def prepare(hourly, table):
    """Aérodromes assez complets, variables (station, puis METAR) et grandeurs à prévoir, une ligne par heure.

    Comme dans la V1.1.1, la ligne H-1 sert au départ de H h."""
    issues = hourly.index + pd.Timedelta(hours=1)
    when, stations = moments(issues), []
    for station, one in table.groupby("station"):
        if (latest(one[~one.index.duplicated(keep="last")][LEVELS], when).notna().mean() >= COMPLETE).all():
            stations.append(station)
    base = fc.base_features(hourly)
    truth = hourly[OWN].copy()
    truth["wet"] = (np.round(hourly["R"], 1) >= WET).astype(float).where(hourly["R"].notna())
    truth["R"] = np.log1p(hourly["R"])
    truth["cover"], truth["storm"] = sky(table, hourly.index)
    return stations, base.to_numpy(), airports(table, when, stations), truth[TARGETS].to_numpy()


def gram(x, y):
    """Produits nécessaires à une régression ; on peut les additionner mois après mois."""
    return x.T @ x, x.T @ y


def solve(products, size, own):
    """Poids de la régression, avec une pénalité par famille de variables."""
    penalty = np.full(size, PENALTY)
    penalty[:own] = fc.RIDGE
    penalty[0] = 0
    return np.linalg.solve(products[0] + np.diag(penalty), products[1])


def design(base, other, index, lead):
    """Variables d'une échéance : constante, heure et saison de l'heure prévue, station, METAR."""
    return np.column_stack([np.ones(len(base)), fc.calendar(index + pd.Timedelta(hours=lead + 1)), base, other])


def scaling(values):
    """Moyenne et écart-type de chaque variable, sans les trous."""
    mean, scale = np.nanmean(values, axis=0), np.nanstd(values, axis=0)
    return mean, np.where(scale > 0, scale, 1)


def scaled(values, mean, scale):
    """Valeurs centrées et réduites ; un trou prend la moyenne, et une valeur jamais vue est bornée."""
    return np.clip(np.nan_to_num((values - mean) / scale), -8, 8)


def limits(fitted, truth):
    """Limites qui annoncent chaque temps aussi souvent qu'il s'est produit : nuageux, couvert, pluie, nuages d'averses."""
    out = []
    for name, least in (("cover", SKY["cover"][0]), ("cover", SKY["cover"][1]), ("wet", 0.5), ("storm", 0.5)):
        k = TARGETS.index(name)
        out.append(np.quantile(fitted[:, k], 1 - np.mean(truth[:, k] >= least)))
    return out


def day_rain(hourly):
    """Pour chaque heure de départ : la pluie des 24 h suivantes dépasse-t-elle chaque seuil ? (lignes x 3, trous si incomplète)"""
    total = hourly["R"].rolling(fc.HORIZON, min_periods=fc.HORIZON).sum().shift(-fc.HORIZON).to_numpy()
    return np.where(np.isnan(total)[:, None], np.nan, total[:, None] >= np.array(LIMITS) - 1e-6)


def chances(raw):
    """Risques bornés, et de plus en plus faibles quand le seuil monte."""
    return np.minimum.accumulate(np.clip(raw, 0, 1), axis=-1)


def learn(hourly, table):
    """Apprend toutes les échéances sur tous les relevés donnés."""
    stations, base, other, truth = prepare(hourly, table)
    size = base.shape[1]
    known = ~np.isnan(base).any(axis=1)
    mean, scale = scaling(np.column_stack([base, other])[known])
    base, other = scaled(base, mean[:size], scale[:size]), scaled(other, mean[size:], scale[size:])
    weights, borders = [], []
    for lead in range(fc.POINTS):
        step = lead + 1
        x, y = design(base, other, hourly.index, lead)[:-step], truth[step:]
        good = known[:-step] & ~np.isnan(y).any(axis=1)
        found = solve(gram(x[good], y[good]), x.shape[1], 1 + CALENDAR + size)
        weights.append(found)
        borders.append(limits(x[good] @ found, y[good]))
    x, y = design(base, other, hourly.index, 0), day_rain(hourly)
    good = known & ~np.isnan(y).any(axis=1)
    risk = solve(gram(x[good], y[good]), x.shape[1], 1 + CALENDAR + size)
    before = np.where(known[:, None], chances(x @ risk), np.nan)
    return {"risk": risk.astype("float32"), "before": before.astype("float16"), "start": np.array(f"{hourly.index[0]:%Y-%m-%d %H:%M}"), "stations": np.array(stations), "mean": mean, "scale": scale, "weights": np.array(weights, dtype="float32"), "limits": np.array(borders),
            "until": np.array(f"{hourly.index[-1]:%Y-%m-%d %H:%M}")}


# --- prévision ---
def convert(raw):
    """Valeurs brutes (… x TARGETS) -> grandeurs affichables."""
    value = {name: raw[..., k] for k, name in enumerate(TARGETS)}
    value["R"] = np.maximum(np.expm1(value["R"]), 0)
    value["H"], value["W"] = np.clip(value["H"], 0, 100), np.maximum(value["W"], 0)
    value["G"] = np.maximum(value["G"], value["W"])
    value["cover"] = np.clip(value["cover"], 0, 8)
    value["wet"], value["storm"] = np.clip(value["wet"], 0, 1), np.clip(value["storm"], 0, 1)
    return value


def weather(raw, borders):
    """Temps de chaque heure : ciel (degage, nuageux, couvert), puis « -pluie » ou « -averses » (pluie et nuages d'averses)."""
    cloud, wet, storm = (raw[..., TARGETS.index(name)] for name in ("cover", "wet", "storm"))
    sky_ = np.where(cloud >= borders[..., 1], "couvert", np.where(cloud >= borders[..., 0], "nuageux", "degage")).astype(object)
    rain = wet >= borders[..., 2]
    return sky_ + np.where(rain, np.where(storm >= borders[..., 3], "-averses", "-pluie"), "").astype(object)


def current(model, hourly, table, issue):
    """Variables d'un départ (station, METAR), ou None s'il manque des données. Rien après le départ n'est lu."""
    past = hourly[hourly.index < issue]
    last = issue - pd.Timedelta(hours=1)
    if past.empty or past.index[-1] != last or past.iloc[-1].isna().all():
        return None  # pas de relevé juste avant l'émission, comme pour la V1.1.1
    base = fc.base_features(past).ffill().loc[[last]].to_numpy()
    table = table[table.index <= moments([issue])[0]]
    other = airports(table, moments([issue]), model["stations"])
    if np.isnan(other).mean() > 0.5:
        return None  # trop peu de METAR récents
    size = base.shape[1]
    return scaled(base, model["mean"][:size], model["scale"][:size]), scaled(other, model["mean"][size:], model["scale"][size:])


def day_chances(model, hourly, table, issue):
    """Risques d'avoir 0,1, 1 et 5 mm ou plus sur 24 h, ou None."""
    found = current(model, hourly, table, issue)
    return None if found is None else chances((design(*found, pd.DatetimeIndex([issue - pd.Timedelta(hours=1)]), 0) @ model["risk"])[0])


def forecast(model, hourly, table, issue):
    """Prévision d'un départ : un tableau comme celui de la V1.1.1, avec le risque de pluie, les nuages et le temps."""
    found, last = current(model, hourly, table, issue), issue - pd.Timedelta(hours=1)
    if found is None:
        return None
    base, other = found
    raw = np.stack([(design(base, other, pd.DatetimeIndex([last]), lead) @ model["weights"][lead])[0] for lead in range(fc.POINTS)])
    return lines(raw, weather(raw, model["limits"]), issue)


def lines(raw, kinds, issue):
    """Met les 25 échéances d'un départ au format des fichiers."""
    value = convert(raw)
    hours = pd.date_range(issue, periods=fc.POINTS, freq="h")
    out = pd.DataFrame({"emission": f"{issue:%Y-%m-%d %H:%M}", "heure": hours.strftime("%Y-%m-%d %H:%M"), "echeance": range(fc.POINTS)})
    for column, key in (("Temperature", "T"), ("Humidity", "H"), ("Pressure", "P"), ("WindStrength", "W"), ("GustStrength", "G"), ("Rain", "R")):
        out[column] = np.round(value[key], 1)
    out[fc.WIND_ANGLE] = np.round(np.degrees(np.arctan2(value["U"], value["V"]))).astype(int) % 360
    out["RainChance"] = np.round(100 * value["wet"]).astype(int)
    out["CloudOctas"], out["ConvectionChance"] = np.round(value["cover"], 1), np.round(100 * value["storm"]).astype(int)
    out["temps"] = kinds
    return out


def path_of(issue):
    """Fichier de la V1.3.1 pour un départ."""
    return FOLDER / fc.forecast_path(issue).relative_to(fc.OUT)


def load(path):
    """Poids enregistrés."""
    with np.load(path) as file:
        return dict(file)


def recent(days=5):
    """METAR des derniers jours : ceux du dépôt, puis les plus récents, qui n'y sont pas encore."""
    tables = read_files(days=days)
    try:
        tables.append(pd.DataFrame([metar.parse(item) for item in metar.fetch(pd.Timestamp.now("UTC")) if item.get("rawOb")]).astype(str).replace("", np.nan))
    except (OSError, ValueError) as error:
        print(f"METAR en direct indisponibles ({error}) : ceux du dépôt servent seuls")
    return messages(tables)


def run(now, since=None):
    """Calcule les départs qui manquent, des dernières 24 h ou depuis une date, et met à jour les fichiers lus par les pages."""
    issues = [issue for issue in fc.departures(since or (now - pd.Timedelta(hours=24)).ceil("h"), now) if not path_of(issue).exists()]
    if not issues:
        return
    model, hourly, table = load(MODEL), fc.load_hourly(), recent((now - (since or now)).days + 5)
    for issue in issues:
        out = forecast(model, hourly, table, issue)
        print(f"{issue:%d/%m %H} h : {'données absentes' if out is None else 'calculé'}")
        if out is None:
            continue
        out["calcul"] = f"{now:%Y-%m-%d %H:%M}"
        path_of(issue).parent.mkdir(parents=True, exist_ok=True)
        out.to_csv(path_of(issue), index=False)
        if issue == fc.departures((now - pd.Timedelta(hours=6)).ceil("h"), now)[-1]:
            LATEST.write_text(json.dumps({"emission": f"{issue:%Y-%m-%d %H:%M}", "lignes": json.loads(out.drop(columns=["emission", "calcul"]).to_json(orient="records"))}, separators=(",", ":")))


# --- rejeu de 2026 ---
GROUPS = {"0-6": (0, 6), "7-12": (7, 12), "13-24": (13, 24), "0-24": (0, 24)}
OTHERS = {"v116": fc.OUT / "v1-5" / "rejeu-2026.csv.gz", "v122": fc.OUT / "v1-2-1" / "rejeu-2026.csv.gz"}
SCORED = {"Temperature": "T", "Humidity": "H", "Pressure": "P", "WindStrength": "W", "GustStrength": "G", "Rain": "R"}


def rebuild(hourly, table, year=2026):
    """Rejoue une année : au début de chaque mois, tout est réappris sur le passé seulement. Renvoie, par échéance,
    les départs, l'observé, la V1.1.1 et la V1.3.1 (valeurs brutes), et les limites du temps."""
    _, base, other, truth = prepare(hourly, table)
    size, before = base.shape[1], hourly.index < f"{year}-01-01"
    known = ~np.isnan(base).any(axis=1)
    values = np.column_stack([base, other])
    values = scaled(values, *scaling(values[known & before]))
    issues = hourly.index + pd.Timedelta(hours=1)
    asked, months, own = issues.isin(fc.departures(issues[0], issues[-1])), pd.date_range(f"{year}-01-01", periods=13, freq="MS"), 1 + CALENDAR + size
    out = []
    for lead in range(fc.POINTS):
        step = lead + 1
        x = design(values[:, :size], values[:, size:], hourly.index, lead)
        y = np.full_like(truth, np.nan)
        y[:-step] = truth[step:]
        good, target = known & ~np.isnan(y).any(axis=1), hourly.index + pd.Timedelta(hours=step)
        total, learned, parts = None, np.zeros(len(x), dtype=bool), []
        for start, end in zip(months[:-1], months[1:]):
            new = good & (target < start) & ~learned
            learned |= new
            part = gram(x[new], y[new])
            total = part if total is None else (total[0] + part[0], total[1] + part[1])
            full, alone = solve(total, x.shape[1], own), solve((total[0][:own, :own], total[1][:own]), own, own)
            now = good & asked & (issues >= start) & (issues < end)
            border = limits(x[learned] @ full, y[learned])
            parts.append((issues[now], y[now], x[now][:, :own] @ alone, x[now] @ full, np.tile(border, (now.sum(), 1))))
        out.append([parts[0][0].append([p[0] for p in parts[1:]]), *(np.concatenate([p[k] for p in parts]) for k in range(1, 5))])
        print(f"échéance {lead} h", flush=True)
    return out


def rebuild_chances(hourly, table, year=2026):
    """Risques de pluie sur 24 h de chaque mois : {mois : risques de toutes les heures, appris sur ce qui précède le mois}."""
    _, base, other, _ = prepare(hourly, table)
    known, values, size = ~np.isnan(base).any(axis=1), np.column_stack([base, other]), base.shape[1]
    values = scaled(values, *scaling(values[known & (hourly.index < f"{year}-01-01")]))
    x, y, out = design(values[:, :size], values[:, size:], hourly.index, 0), day_rain(hourly), {}
    for month in range(1, 13):
        past = known & ~np.isnan(y).any(axis=1) & (hourly.index + pd.Timedelta(hours=fc.POINTS) < pd.Timestamp(year, month, 1))
        out[month] = np.where(known[:, None], chances(x @ solve(gram(x[past], y[past]), x.shape[1], 1 + CALENDAR + size)), np.nan)
    return out


def write_replay(replayed):
    """Enregistre les prévisions rejouées, au format des prévisions."""
    common = pd.DatetimeIndex(sorted(set.intersection(*(set(part[0]) for part in replayed))))
    places = [part[0].get_indexer(common) for part in replayed]
    frames = []
    for k, issue in enumerate(common):
        raw, borders = (np.stack([part[n][place[k]] for part, place in zip(replayed, places)]) for n in (3, 4))
        frames.append(lines(raw, weather(raw, borders), issue))
    pd.concat(frames, ignore_index=True).drop(columns="heure").to_csv(REPLAY, index=False, compression={"method": "gzip", "mtime": 0})


def measured(raw):
    """Observations : mêmes transformations que les prévisions."""
    return {"T": raw[:, 0], "H": raw[:, 1], "P": raw[:, 2], "W": raw[:, 3], "G": raw[:, 6], "R": np.expm1(raw[:, 7])}


def scores(replayed):
    """Scores du rejeu : erreur par variable et par groupe d'échéances, puis justesse des temps annoncés."""
    others = {name: pd.read_csv(path, parse_dates=["emission"]).set_index(["emission", "echeance"]) for name, path in OTHERS.items()}
    errors, hits = {}, {}
    for lead, (issues, truth, alone, full, borders) in enumerate(replayed):
        keys = pd.MultiIndex.from_arrays([issues, np.full(len(issues), lead)])
        both = np.all([keys.isin(table.index) for table in others.values()], axis=0)
        seen, ours = measured(truth), {"v111": convert(alone), "v131": convert(full)}
        for column, key in SCORED.items():
            for name in ("v111", "v131"):
                errors.setdefault((column, name), []).append((ours[name][key] - seen[key])[both])
            for name, table in others.items():
                errors.setdefault((column, name), []).append(table[column].reindex(keys[both]).to_numpy() - seen[key][both])
        previous = truth_at_issue(replayed, issues)
        facts = {"couvert": (truth[:, TARGETS.index("cover")] >= SKY["cover"][1], full[:, TARGETS.index("cover")] >= borders[:, 1], previous["cover"] >= SKY["cover"][1]),
                 "pluie": (truth[:, TARGETS.index("wet")] >= 0.5, full[:, TARGETS.index("wet")] >= borders[:, 2], previous["wet"] >= 0.5),
                 "averses": (truth[:, TARGETS.index("storm")] >= 0.5, full[:, TARGETS.index("storm")] >= borders[:, 3], previous["storm"] >= 0.5)}
        for name, fact in facts.items():
            hits.setdefault(name, []).append(fact)
    content = {"annee": 2026, "departs": int(len(replayed[0][0])), "variables": {}, "temps": {}}
    for column in SCORED:
        content["variables"][column] = {group: {name: round(float(np.sqrt(np.mean(np.concatenate(errors[column, name][a:b + 1]) ** 2))), 3)
                                                for name in ("v111", "v116", "v122", "v131")} for group, (a, b) in GROUPS.items()}
    for name, parts in hits.items():
        content["temps"][name] = {}
        for group, (a, b) in {"1-3": (1, 3), "4-6": (4, 6), "7-12": (7, 12), "13-24": (13, 24)}.items():
            fact, said, same = (np.concatenate([part[k] for part in parts[a:b + 1]]) for k in range(3))
            content["temps"][name][group] = {"cas": round(100 * float(fact.mean()), 1), **{key: [round(100 * float(fact[call].mean())), round(100 * float(call[fact].mean()))]
                                                                                            for key, call in (("v131", said), ("persistance", same))}}
    return content


def truth_at_issue(replayed, issues):
    """Temps observé à l'heure d'émission (échéance 0), pour la comparaison « rien ne change »."""
    first = pd.DataFrame(replayed[0][1], index=replayed[0][0], columns=TARGETS)
    return first.reindex(issues)


def main():
    """Prévision, apprentissage ou rejeu, selon l'option."""
    if len(sys.argv) < 3 or sys.argv[1] == "--depuis":
        run(pd.Timestamp.now("Europe/Paris").tz_localize(None), pd.Timestamp(sys.argv[2]) if len(sys.argv) > 2 else None)
        fc.write_chain_matrices("v131", FOLDER, REPLAY)
        return
    hourly, table = fc.load_hourly(), messages(read_files(archive=sys.argv[2]))
    if sys.argv[1] == "--apprendre":
        # comme dans le rejeu : un mois est prévu avec ce qui était connu à son début
        hourly = hourly[hourly.index < pd.Timestamp.now("Europe/Paris").tz_localize(None).normalize().replace(day=1)]
        FOLDER.mkdir(parents=True, exist_ok=True)
        model = learn(hourly, table)
        np.savez_compressed(MODEL, **model)
        print(f"{len(model['stations'])} aérodromes, relevés jusqu'au {model['until']}")
    elif sys.argv[1] == "--rejeu":
        hourly = hourly[hourly.index < "2027-01-02"]
        replayed = rebuild(hourly, table)
        write_replay(replayed)
        RESULT.write_text(json.dumps(scores(replayed), separators=(",", ":"), allow_nan=False))
        print(RESULT.read_text())
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
