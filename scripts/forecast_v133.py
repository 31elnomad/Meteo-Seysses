"""Prévision V1.3.3, 4e chaîne en double : les trois méthodes de la V1.2.2, avec les METAR et les stations proches.

  température, humidité, pression, rafales   moyenne d'une régression ridge, d'un arbre boosté et de 8 réseaux de neurones, qui reçoivent
                                             nos relevés, 17 stations Météo-France à moins de 50 km et une trentaine d'aérodromes à moins de
                                             300 km (scripts/voisins.py). Humidité et rafales : plus la correction des erreurs récentes ;
  vent et direction                          V1.2.2, ou V1.3.1 quand elle s'arrêtera : les voisins n'y apportent rien ;
  pluie, risque, nuages et temps             V1.3.1.
La règle des fortes chaleurs de la V1.2.2 n'est pas reprise : avec les voisins, elle augmente l'erreur, même au-dessus de 30 °C.
Une station ou un aérodrome absent est remplacé par sa valeur habituelle ; sans METAR du tout, pas de prévision.

Usage : python scripts/forecast_v133.py                      (départs des dernières 24 h qui manquent ; demande lightgbm)
        python scripts/forecast_v133.py --apprendre ARCHIVE  (ARCHIVE : metar-AAAA.csv.gz et stations-historique.csv.gz ; demande aussi torch)
                                                    --avant DATE : seulement les relevés d'avant cette date (heure de Paris)
        python scripts/forecast_v133.py --depuis DATE        (départs qui manquent depuis cette date)
        python scripts/forecast_v133.py --rejeu ARCHIVE N    (trimestre N de 2026, 1 à 4 ; une dizaine de minutes chacun)
        python scripts/forecast_v133.py --reunir             (réunit les quatre trimestres dans rejeu-2026.csv.gz)
        python scripts/forecast_v133.py --noter              (scores de 2026 rejouée)
"""
import gzip
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor

os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

import numpy as np
import pandas as pd

import essai_v12 as essai
import essai_v121 as v121
import forecast as fc
import forecast_v121
import forecast_v131 as v131
import forecast_v132 as v132
import voisins

FOLDER = fc.OUT / "v1-3-3"
MODELS, LATEST, REPLAY = FOLDER / "modeles", FOLDER / "derniere.json", FOLDER / "rejeu-2026.csv.gz"
RESULT = fc.OUT / "essai-v1-3-3.json"
HOUR, LEADS = v121.HOUR, fc.POINTS
KEYS = {"T": "Temperature", "H": "Humidity", "P": "Pressure", "G": "GustStrength"}
RAW = {"H": "HumidityBrut", "G": "GustStrengthBrut"}
# correction des erreurs récentes, pour 4 départs par jour : mêmes durées et même prudence que la V1.2.2 (qui comptait 8 départs)
CORRECTIONS = {"H": (15, 30, 1), "G": (30, 10, 12)}
WEIGHT = 0.25  # poids donné aux voisins dans la régression : plus petit, plus ils sont pénalisés
DEPARTURES = (0, 6, 12, 18)
PATIENCE = pd.Timedelta(minutes=40)  # au-delà, on part même si des stations manquent
TAIL = forecast_v121.TAIL  # heures de relevés gardées pour un départ


def moments(issues):
    """Départs (heure de Paris) -> UTC."""
    return pd.DatetimeIndex(issues).tz_localize("Europe/Paris", ambiguous=True, nonexistent="shift_forward").tz_convert("UTC")


def own_of(hourly):
    """Notre température, notre point de rosée et notre pression, à la dernière heure connue de chaque départ."""
    filled = hourly.ffill(limit=6)
    return {"T": filled["T"].to_numpy(), "D": v121.dew_point(filled["T"], filled["H"]).to_numpy(), "P": filled["P"].to_numpy()}


def neighbours(hourly, tables, messages, places, airports):
    """Variables des voisins, une ligne par heure de `hourly` ; la ligne H-1 sert au départ de H h, comme partout."""
    issues = hourly.index + HOUR
    when, own = moments(issues), own_of(hourly)
    kept = ~when.duplicated()  # changement d'heure : deux lignes pour le même instant
    found = voisins.inputs(tables, messages, when[kept], v131.moments(issues)[kept], {key: value[kept] for key, value in own.items()}, places, airports)
    return found.reindex(when).set_axis(hourly.index)


# --- régression ---
def ridge_inputs(hourly, lead):
    """Variables de la V1.1.3 (relevés, calendrier, soleil), une ligne par départ."""
    return essai.inputs(fc.base_features(hourly).ffill(limit=6).to_numpy(), hourly.index + HOUR, lead, "v13")


def ridge_group(seasonal, other, y):
    """Régression d'un groupe de départs : (constante, poids de nos variables, poids des voisins). `other` : voisins centrés et réduits."""
    x = np.column_stack([seasonal, other])
    center, width = x.mean(axis=0), x.std(axis=0)
    width[~(width > 1e-9)] = 1
    size = seasonal.shape[1]
    z = (x - center) / width
    z[:, size:] *= WEIGHT
    weights = np.linalg.solve(z.T @ z + fc.RIDGE * np.eye(z.shape[1]), z.T @ (y - y.mean(axis=0)))
    weights[size:] *= WEIGHT
    weights = weights / width[:, None]
    return np.vstack([y.mean(axis=0) - center @ weights, weights])


def ridge_learn(job):
    """Une échéance : centre et largeur de nos variables, puis les poids de chaque heure de départ."""
    hourly, other, lead = job
    x, index = ridge_inputs(hourly, lead), hourly.index
    good, lines = ~np.isnan(x).any(axis=1), np.arange(len(x))
    center, width = x[good].mean(axis=0), x[good].std(axis=0)
    width[~(width > 1e-9)] = 1
    seasonal = essai.by_season((x - center) / width, pd.DatetimeIndex(index + (lead + 1) * HOUR))
    y = np.column_stack([hourly[key].shift(-lead - 1).to_numpy() for key in KEYS])
    good &= ~np.isnan(y).any(axis=1) & (lines >= v121.FIRST)
    hours, weights = (index + HOUR).hour.to_numpy(), []
    for hour in DEPARTURES:
        away = np.abs(hours - hour)
        near = good & (np.minimum(away, 24 - away) <= 1)
        weights.append(ridge_group(seasonal[near], other[near], y[near]))
    return center, width, np.array(weights)


def ridge_predict(models, hourly, other, issue):
    """Prévision de la régression pour le départ qui suit la dernière ligne : {paramètre : échéances}."""
    out = np.empty((LEADS, len(KEYS)))
    for lead in range(LEADS):
        x = (ridge_inputs(hourly, lead)[-1:] - models["center"][lead]) / models["width"][lead]
        row = np.concatenate([[1], essai.by_season(x, pd.DatetimeIndex([issue + lead * HOUR]))[0], other[-1]])
        out[lead] = row @ models["weights"][lead][DEPARTURES.index(issue.hour)]
    return {key: out[:, k] for k, key in enumerate(KEYS)}


# --- apprentissage ---
def ready(table, medians=None):
    """Variables des voisins sans trou : (tableau, valeurs habituelles)."""
    medians = table.median() if medians is None else medians
    return table.fillna(medians).astype("float32"), medians


def learn_one(job):
    """Un modèle dans son propre processus : arbre d'un paramètre, ou réseau."""
    kind, hourly, other, *rest = job
    now, last = v121.state(hourly), len(hourly) - 1
    if kind == "arbre":
        return v121.tree_model(hourly, pd.concat([now, other], axis=1), rest[0], last).model_to_string()
    position, x, y = v121.network_examples(hourly, now)
    x = np.column_stack([x, other.to_numpy()[position]])
    past = (position + LEADS <= last) & ~np.isnan(x).any(axis=1)
    return v121.train_network(x[past], y[past], *rest)


def learn(hourly, archive, pool):
    """Apprend tout sur les relevés donnés."""
    hourly = v121.regular(hourly)
    tables, messages = voisins.history(archive), v131.messages(v131.read_files(archive=archive))
    places, airports = voisins.nearby(tables), voisins.complete(messages, v131.moments(hourly.index + HOUR))
    other, medians = ready(neighbours(hourly, tables, messages, places, airports))
    center, width = other.mean().to_numpy(), np.array(other.std(ddof=0))
    width[~(width > 1e-9)] = 1
    scaled = (other.to_numpy(dtype=float) - center) / width
    networks = [pool.submit(learn_one, ("reseau", hourly, other, seed, *net)) for net in v121.NETS for seed in range(4)]
    trees = {key: pool.submit(learn_one, ("arbre", hourly, other, key)) for key in KEYS}
    ridge = list(pool.map(ridge_learn, [(hourly, scaled, lead) for lead in range(LEADS)]))
    return {"ridge": {"center": np.array([part[0] for part in ridge]), "width": np.array([part[1] for part in ridge]), "weights": np.array([part[2] for part in ridge]), "other_center": center, "other_width": width},
            "arbres": {key: job.result() for key, job in trees.items()}, "reseaux": [job.result() for job in networks],
            "infos": infos(places, airports, medians, hourly.index[-1])}


def infos(places, airports, medians, until):
    """Ce qu'il faut savoir pour refaire les mêmes variables."""
    return {"jusqu_a": f"{until:%Y-%m-%d %H:%M}", "stations": json.loads(places[["station", "direction", "vent"]].to_json(orient="records")), "aerodromes": list(airports),
            "habituel": {name: round(float(value), 4) for name, value in medians.items()}}


def save(models, folder):
    """Enregistre les modèles."""
    folder.mkdir(parents=True, exist_ok=True)
    for key, text in models["arbres"].items():
        (folder / f"arbre-{key}.txt.gz").write_bytes(gzip.compress(text.encode(), mtime=0))
    np.savez_compressed(folder / "reseaux.npz", **{f"{k}/{name}": value.astype("float16" if name.startswith(("deep", "direct")) else "float32") for k, weights in enumerate(models["reseaux"]) for name, value in weights.items()})
    np.savez_compressed(folder / "ridge.npz", **{name: value.astype("float32" if name == "weights" else "float64") for name, value in models["ridge"].items()})
    (folder / "infos.json").write_text(json.dumps(models["infos"], separators=(",", ":"), allow_nan=False))


def load(folder):
    """Relit les modèles."""
    networks = {}
    with np.load(folder / "reseaux.npz") as file:
        for name in file.files:
            k, part = name.split("/")
            networks.setdefault(int(k), {})[part] = file[name].astype("float32")
    with np.load(folder / "ridge.npz") as file:
        ridge = dict(file)
    return {"ridge": ridge, "arbres": {key: gzip.decompress((folder / f"arbre-{key}.txt.gz").read_bytes()).decode() for key in KEYS}, "reseaux": [networks[k] for k in sorted(networks)],
            "infos": json.loads((folder / "infos.json").read_text())}


# --- rejeu de 2026 ---
def replay(hourly, archive, quarter, pool):
    """Rejoue un trimestre : tout est appris sur ce qui le précède. Écrit la moyenne des trois méthodes, sans correction (rejeu-N.npz)."""
    import lightgbm as lgb
    hourly = v121.regular(hourly[hourly.index < "2027-01-01"])
    first = pd.Timestamp(2026, 3 * quarter - 2, 1)
    issues = pd.date_range(first, first + pd.DateOffset(months=3), freq="6h", inclusive="left")
    position = hourly.index.get_indexer(issues - HOUR)
    known = hourly.iloc[position].notna().any(axis=1).to_numpy()
    issues, position = issues[known], position[known]
    models = learn(hourly[hourly.index < first], archive, pool)
    notes, ridge = models["infos"], models["ridge"]
    tables, messages = voisins.history(archive), v131.messages(v131.read_files(archive=archive))
    other, _ = ready(neighbours(hourly, tables, messages, pd.DataFrame(notes["stations"]), notes["aerodromes"]), pd.Series(notes["habituel"]))
    scaled = ((other.to_numpy(dtype=float) - ridge["other_center"]) / ridge["other_width"])[position]
    straight = np.empty((len(issues), LEADS, len(KEYS)))
    for lead in range(LEADS):
        x = (ridge_inputs(hourly, lead)[position] - ridge["center"][lead]) / ridge["width"][lead]
        rows = np.column_stack([np.ones(len(issues)), essai.by_season(x, issues + lead * HOUR), scaled])
        straight[:, lead] = np.einsum("ij,ijk->ik", rows, ridge["weights"][lead][[DEPARTURES.index(hour) for hour in issues.hour]])
    now = v121.state(hourly)
    full, filled, order = pd.concat([now, other], axis=1), hourly.ffill(limit=6), list(v121.COLUMNS)
    x = np.column_stack([v121.sequence(hourly, now, position), other.to_numpy()[position]])
    network = np.mean([v121.apply_network(weights, x) for weights in models["reseaux"]], axis=0)
    out = {}
    for k, key in enumerate(KEYS):
        trees = v121.tree_predict(lgb.Booster(model_str=models["arbres"][key]), hourly, full, position, key)
        out[key] = (straight[:, :, k] + trees + network[:, order.index(key)] + filled[key].to_numpy()[position][:, None]) / 3
    np.savez_compressed(FOLDER / f"rejeu-{quarter}.npz", emission=issues.strftime("%Y-%m-%d %H:%M").to_numpy(dtype="U16"), **{key: value.astype("float32") for key, value in out.items()})


def gather(hourly):
    """Réunit les quatre trimestres rejoués : correction des erreurs récentes, vent de la V1.2.2, pluie et nuages de la V1.3.1 (rejeu-2026.csv.gz)."""
    parts = []
    for quarter in range(1, 5):
        with np.load(FOLDER / f"rejeu-{quarter}.npz") as file:
            parts.append(dict(file))
    issues = pd.DatetimeIndex(np.concatenate([part["emission"] for part in parts]))
    raw = {key: np.concatenate([part[key] for part in parts]).astype(float) for key in KEYS}
    values = dict(raw)
    for key, setting in CORRECTIONS.items():
        seen = np.column_stack([hourly[key].reindex(issues + lead * HOUR).to_numpy() for lead in range(LEADS)])
        values[key] = v121.corrected(raw[key], seen, issues, *setting)
    second, metar = (dict(tuple(pd.read_csv(path).groupby("emission"))) for path in (v121.REPLAY, v131.REPLAY))
    names = issues.strftime("%Y-%m-%d %H:%M")
    frames = [assemble({key: value[i] for key, value in values.items()}, {key: value[i] for key, value in raw.items()}, second[name], metar[name])
              for i, name in enumerate(names) if name in second and name in metar]
    pd.concat(frames).to_csv(REPLAY, index=False, compression={"method": "gzip", "mtime": 0})


# --- scores de 2026 ---
def note(hourly):
    """Écrit les erreurs de juillet à décembre 2026 rejouée, face aux cinq autres versions, et les gains (%) face à la V1.2.2 et à la V1.3.2."""
    tables, seen, _ = v132.checked(hourly)
    index = tables["v131"].index
    tables["v133"] = pd.read_csv(REPLAY, parse_dates=["emission"]).set_index(v132.KEYS).reindex(index)
    issues, leads = index.get_level_values(0), index.get_level_values(1).to_numpy()
    late, weeks = (issues >= v132.CHECK) & tables["v133"]["Temperature"].notna().to_numpy(), ((issues - v132.CHECK).days // 7).to_numpy()
    content = {"departs": int(late.sum() // LEADS), "variables": {}, "gains": {}, "gains_v132": {}}
    for column, key in v131.SCORED.items():
        errors = {name: table[column].to_numpy(dtype=float) - seen[key].to_numpy() for name, table in tables.items()}
        errors = {name: np.where(np.isnan(sum(errors.values())), np.nan, error) for name, error in errors.items()}
        for part in ("variables", "gains", "gains_v132"):
            content[part][column] = {}
        for group, (low, high) in v131.GROUPS.items():
            rows = late & (leads >= low) & (leads <= high)
            content["variables"][column][group] = {name: round(essai.rmse(error[rows]), 3) for name, error in errors.items()}
            for part, other in (("gains", "v122"), ("gains_v132", "v132")):
                before, after = errors[other][rows], errors["v133"][rows]
                content[part][column][group] = [round(100 * (1 - essai.rmse(after) / essai.rmse(before)), 1), *essai.spread(before, after, weeks[rows])]
    RESULT.write_text(json.dumps(content, separators=(",", ":"), allow_nan=False))
    return content


# --- prévision ---
def path_of(issue):
    """Fichier de la V1.3.3 pour un départ."""
    return FOLDER / fc.forecast_path(issue).relative_to(fc.OUT)


def raw_forecast(models, hourly, tables, messages, issue):
    """Moyenne des trois méthodes, sans correction : {paramètre : échéances}, ou None si les METAR manquent. Rien après le départ n'est lu."""
    import lightgbm as lgb
    notes = models["infos"]
    places = pd.DataFrame(notes["stations"])
    now_utc = moments([issue])[0]
    messages, tables = messages[messages.index <= now_utc], {name: table[table.index <= now_utc] for name, table in tables.items()}
    near = neighbours(hourly.iloc[-1:], tables, messages, places, notes["aerodromes"])
    if near[[f"{name}T" for name in notes["aerodromes"]]].isna().to_numpy().mean() > 0.5:
        return None
    other, _ = ready(near, pd.Series(notes["habituel"]))
    ridge = models["ridge"]
    found = ridge_predict(ridge, hourly, (other.to_numpy(dtype=float) - ridge["other_center"]) / ridge["other_width"], issue)
    now, position = v121.state(hourly), np.array([len(hourly) - 1])
    full = pd.concat([now, pd.DataFrame(np.repeat(other.to_numpy(), len(now), axis=0), index=now.index, columns=other.columns)], axis=1)
    trees = {key: v121.tree_predict(lgb.Booster(model_str=text), hourly, full, position, key)[0] for key, text in models["arbres"].items()}
    x = np.column_stack([v121.sequence(hourly, now, position), other.to_numpy()])
    network, filled = np.mean([v121.apply_network(weights, x) for weights in models["reseaux"]], axis=0)[0], hourly.ffill(limit=6).iloc[-1]
    order = list(v121.COLUMNS)
    return {key: (found[key] + trees[key] + network[order.index(key)] + filled[key]) / 3 for key in KEYS}


def history(issue):
    """Moyennes sans correction des départs antérieurs : 2026 rejouée, puis le direct."""
    frames = [pd.read_csv(REPLAY)] + [pd.read_csv(path) for path in sorted(FOLDER.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))]
    table = pd.concat([frame[["emission", "echeance", *RAW.values()]] for frame in frames], ignore_index=True)
    table["emission"] = pd.to_datetime(table["emission"])
    return table[(table["emission"] < issue) & (table["emission"] >= issue - pd.Timedelta(days=75))].sort_values(["emission", "echeance"])


def corrected(raw, past, hourly, issue):
    """Ajoute l'erreur moyenne des derniers départs, pour l'humidité et les rafales."""
    out = dict(raw)
    emissions = pd.DatetimeIndex(past["emission"].to_numpy()[::LEADS]).append(pd.DatetimeIndex([issue]))
    for key, column in RAW.items():
        seen = np.column_stack([hourly[key].reindex(emissions + lead * HOUR).to_numpy() for lead in range(LEADS)])
        predicted = np.vstack([past[column].to_numpy().reshape(-1, LEADS), raw[key]])
        # v121.corrected compte 8 départs par jour : CORRECTIONS est donné pour 4
        out[key] = v121.corrected(predicted, seen, emissions, *CORRECTIONS[key])[-1]
    return out


def assemble(values, raw, wind, metar):
    """Met tout dans un tableau. Les colonnes viennent de la V1.3.1 (`metar`) ; `wind` : la version qui donne le vent."""
    out = metar.drop(columns="calcul", errors="ignore").copy()
    for column in ("WindStrength", fc.WIND_ANGLE):
        out[column] = wind[column].to_numpy()
    for key, column in KEYS.items():
        out[column] = np.round(values[key], 1)
    out["Humidity"] = out["Humidity"].clip(0, 100)
    out["GustStrength"] = np.maximum(out["GustStrength"], out["WindStrength"])
    for key, column in RAW.items():
        out[column] = np.round(raw[key], 3)
    return out


def write(out, issue, now):
    """Enregistre un départ, et le dernier pour les pages."""
    path_of(issue).parent.mkdir(parents=True, exist_ok=True)
    out.assign(calcul=f"{now:%Y-%m-%d %H:%M}").to_csv(path_of(issue), index=False)
    if not LATEST.exists() or json.loads(LATEST.read_text())["emission"] <= f"{issue:%Y-%m-%d %H:%M}":
        LATEST.write_text(json.dumps({"emission": f"{issue:%Y-%m-%d %H:%M}", "lignes": json.loads(out.drop(columns=["emission", *RAW.values()]).to_json(orient="records"))}, separators=(",", ":")))


def run(now, since=None):
    """Calcule les départs qui manquent, des dernières 24 h ou depuis une date (4 jours au plus), une fois la V1.3.1 faite."""
    issues = [issue for issue in fc.departures(since or (now - pd.Timedelta(hours=24)).ceil("h"), now) if v131.path_of(issue).exists() and not path_of(issue).exists()]
    if not issues:
        return
    models, hourly, tables, messages = load(MODELS), fc.load_hourly(), voisins.live(), v131.messages(v131.read_files(days=5))
    for issue in issues:
        # la V1.2.2 part un peu plus tard : on l'attend 2 h, puis le vent vient de la V1.3.1
        second = forecast_v121.path_of(issue)
        if not second.exists() and now - issue < pd.Timedelta(hours=2) and issue <= forecast_v121.END:
            continue
        # le relevé des stations de l'heure du départ arrive vers H+6
        when = moments([issue])[0]
        if now - issue < PATIENCE and not (when in tables["T"].index and tables["T"].loc[when].notna().sum() >= 0.5 * len(models["infos"]["stations"])):
            continue
        known = hourly[hourly.index < issue]
        if known.empty or known.index[-1] != issue - HOUR or known.iloc[-1].isna().all():
            continue
        known = v121.regular(known)
        raw = raw_forecast(models, known.iloc[-TAIL:], tables, messages, issue)
        print(f"V1.3.3, {issue:%d/%m %H} h : {'METAR absents' if raw is None else 'calculée'}", flush=True)
        if raw is None:
            continue
        metar = pd.read_csv(v131.path_of(issue))
        wind = pd.read_csv(second) if second.exists() else metar
        write(assemble(corrected(raw, history(issue), known, issue), raw, wind, metar), issue, now)
    fc.write_chain_matrices("v133", FOLDER, REPLAY)  # page Jour par jour


def option(name):
    """Date qui suit une option, ou None."""
    return pd.Timestamp(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else None


def main():
    """Prévision ou apprentissage, selon l'option."""
    now = pd.Timestamp.now("Europe/Paris").tz_localize(None)
    if "--apprendre" in sys.argv:
        hourly = fc.load_hourly()
        with ProcessPoolExecutor() as pool:
            save(learn(hourly[hourly.index < (option("--avant") or now.floor("h"))], sys.argv[2], pool), MODELS)
    elif "--rejeu" in sys.argv:
        with ProcessPoolExecutor() as pool:
            replay(fc.load_hourly(), sys.argv[2], int(sys.argv[3]), pool)
    elif "--reunir" in sys.argv:
        gather(fc.load_hourly())
    elif "--noter" in sys.argv:
        print(json.dumps(note(fc.load_hourly())))
    else:
        run(now, option("--depuis"))


if __name__ == "__main__":
    main()
