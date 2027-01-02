"""Prévision V1.2.2 en direct : 2e chaîne en double, du 01/01/2027 à 0 h au 31/01/2027 à 21 h.

La méthode est décrite dans scripts/essai_v121.py : moyenne de la V1.1.6, d'un arbre boosté et d'un réseau de neurones.
La quantité de pluie vient des risques sur 24 h (scripts/essai_v122.py). Cette chaîne s'appelait V1.2.1 jusqu'au 01/01/2027 au soir.
  --apprendre   apprend les modèles sur les relevés antérieurs au 01/01/2027 à 0 h et les enregistre dans data/previsions/v1-2-1/modeles/.
                Fait une fois, à la main (une dizaine de minutes, demande lightgbm et torch). Dans le rejeu aussi, un apprentissage sert trois mois.
  sans option   calcule les émissions qui manquent, avec les seuls relevés antérieurs à chacune (demande lightgbm), écrit
                data/previsions/v1-2-1/AAAA/MM/AAAA-MM-JJ_HH.csv, puis met à jour la comparaison affichée par la page Double.
Les colonnes « brut » sont les moyennes avant correction des erreurs récentes : elles servent à corriger les prévisions suivantes.
"""
import argparse
import gzip
import os
from concurrent.futures import ProcessPoolExecutor

os.environ.setdefault("OMP_NUM_THREADS", "1")

import numpy as np
import pandas as pd

import essai_v121 as v121
import essai_v122 as v122
import forecast as fc
import forecast_v15 as v116

START, END = v116.START, v116.END
FOLDER = v116.CHAINS["v121"]
MODELS, HISTORY = FOLDER / "modeles", FOLDER / "moyennes-fin-2026.csv.gz"
HISTORY_START = pd.Timestamp("2026-11-01")  # la correction regarde 60 jours en arrière
LEARNED = pd.Timestamp("2026-10-01")  # modèles des prévisions de fin 2026, comme dans le rejeu
TAIL = 90 * 24  # heures de relevés gardées pour calculer les variables d'une émission
TREES = [*v121.COLUMNS, *fc.WIND_COMPONENTS]
RAW = {key: f"{column}Brut" for key, column in v121.COLUMNS.items() if key in v121.CORRECTIONS}


def path_of(issue):
    """Fichier de la V1.2.2 pour une émission."""
    return FOLDER / fc.forecast_path(issue).relative_to(fc.OUT)


# --- apprentissage ---
def learn(job):
    """Apprend un modèle sur les relevés donnés : réseaux, arbre d'un paramètre ou arbres de la pluie."""
    kind, hourly, *rest = job
    now, last = v121.state(hourly), len(hourly) - 1
    if kind == "reseau":
        return v121.train_networks(v121.network_examples(hourly, now), last, *rest)
    if kind == "arbre":
        return v121.tree_model(hourly, now, rest[0], last).model_to_string()
    return [model.model_to_string() for model in v121.rain_models(hourly, v121.rain_inputs(hourly, now), last, rest[0])]


def learn_all(hourly, rain=True):
    """Tous les modèles, appris sur `hourly` : {"reseaux": [...], "arbres": {...}, "pluie": [...]}."""
    hourly = v121.regular(hourly)
    jobs = [("reseau", hourly, *net) for net in v121.NETS] + [("arbre", hourly, key) for key in TREES] + ([("pluie", hourly, lead) for lead in range(v121.NEAR_LEADS)] if rain else [])
    with ProcessPoolExecutor() as pool:
        found = list(pool.map(learn, jobs))
    count = len(v121.NETS)
    return {"reseaux": [weights for group in found[:count] for weights in group], "arbres": dict(zip(TREES, found[count:])), "pluie": found[count + len(TREES):]}


def save(models):
    """Enregistre les modèles ; les poids des réseaux sont arrondis (16 bits), ce qui ne change pas les prévisions."""
    MODELS.mkdir(parents=True, exist_ok=True)
    texts = {f"arbre-{key}": text for key, text in models["arbres"].items()} | {f"pluie-{lead}-{k}": text for lead, pair in enumerate(models["pluie"]) for k, text in enumerate(pair)}
    for name, text in texts.items():
        (MODELS / f"{name}.txt.gz").write_bytes(gzip.compress(text.encode(), mtime=0))
    small = lambda name, value: value.astype("float16" if name.startswith(("deep", "direct")) else "float32")
    np.savez_compressed(MODELS / "reseaux.npz", **{f"{k}/{name}": small(name, value) for k, weights in enumerate(models["reseaux"]) for name, value in weights.items()})


def load():
    """Relit les modèles enregistrés."""
    read = lambda name: gzip.decompress((MODELS / f"{name}.txt.gz").read_bytes()).decode()
    with np.load(MODELS / "reseaux.npz") as stored:
        networks = {}
        for name in stored.files:
            k, part = name.split("/")
            networks.setdefault(int(k), {})[part] = stored[name].astype("float32")
    return {"reseaux": [networks[k] for k in sorted(networks)], "arbres": {key: read(f"arbre-{key}") for key in TREES},
            "pluie": [[read(f"pluie-{lead}-{k}") for k in (0, 1)] for lead in range(v121.NEAR_LEADS)]}


# --- prévision ---
def means(models, hourly, issues, ridge):
    """Moyenne des trois méthodes, sans correction : ({paramètre : émissions x échéances}, direction). `ridge` : la V1.1.6, triée."""
    import lightgbm as lgb
    now, position = v121.state(hourly), hourly.index.get_indexer(issues - v121.HOUR)
    trees = {key: v121.tree_predict(lgb.Booster(model_str=models["arbres"][key]), hourly, now, position, key) for key in TREES}
    network = v121.network_predict(models["reseaux"], hourly, now, position)
    own = {column: ridge[column].to_numpy(dtype=float).reshape(-1, fc.POINTS) for column in fc.SCORED}
    mean = {key: (own[column] + trees[key] + network[key]) / 3 for key, column in v121.COLUMNS.items()}
    return mean, v121.mean_direction(own[fc.WIND_ANGLE], np.degrees(np.arctan2(trees["U"], trees["V"])))


def near_chance(models, hourly):
    """Risque de pluie (0 à 1) des deux premières heures après la dernière heure de `hourly`."""
    import lightgbm as lgb
    x = v121.rain_inputs(hourly, v121.state(hourly))[-1:]
    return [float(np.mean([lgb.Booster(model_str=text).predict(x)[0] for text in pair])) for pair in models["pluie"]]


def history(issue):
    """Moyennes sans correction des émissions antérieures : fin 2026 rejouée, puis les prévisions faites en direct."""
    frames = [pd.read_csv(HISTORY)] + [pd.read_csv(path_of(past)) for past in pd.date_range(START, issue - v121.HOUR, freq="3h") if path_of(past).exists()]
    table = pd.concat([frame[["emission", "echeance", *RAW.values()]] for frame in frames], ignore_index=True)
    return table.assign(emission=pd.to_datetime(table["emission"])).sort_values(["emission", "echeance"])


def forecast(models, hourly, issue, ridge, past):
    """Prévision V1.2.2 d'une émission. `ridge` : la V1.1.6 de la même émission ; `past` : les moyennes des émissions antérieures (history)."""
    known = hourly[hourly.index < issue]
    if known.empty or known.index[-1] != issue - v121.HOUR or known.iloc[-1].isna().all() or len(ridge) != fc.POINTS:
        return None
    known = v121.regular(known)
    recent, issues = known.iloc[-TAIL:], pd.DatetimeIndex([issue])
    mean, angle = means(models, recent, issues, ridge)
    table = ridge[["emission", "heure", "echeance"]].copy()
    for key, column in RAW.items():
        before = past[column].to_numpy().reshape(-1, fc.POINTS)
        emissions = pd.DatetimeIndex(past["emission"].to_numpy()[::fc.POINTS]).append(issues)
        seen = np.column_stack([known[key].reindex(emissions + lead * v121.HOUR).to_numpy() for lead in range(fc.POINTS)])
        table[column] = mean[key][0].round(3)
        mean[key] = v121.corrected(np.vstack([before, mean[key]]), seen, emissions, *v121.CORRECTIONS[key])[-1:]
    mean["T"] = v121.hot_days(ridge["Temperature"].to_numpy(dtype=float)[None, :], mean["T"])
    for key, column in v121.COLUMNS.items():
        table[column] = np.round(mean[key][0], 1)
    table["Humidity"], table["WindStrength"] = table["Humidity"].clip(0, 100), table["WindStrength"].clip(lower=0)
    table["GustStrength"] = np.maximum(table["GustStrength"], table["WindStrength"])
    table[fc.WIND_ANGLE] = (np.round(angle[0]) % 360).astype(int)
    chance = ridge["RainChance"].to_numpy(dtype=int).copy()
    chance[:v121.NEAR_LEADS] = [round(100 * value) for value in near_chance(models, recent)]
    rain = v122.live(known, issue, chance)
    table["Rain"] = ridge["Rain"].to_numpy() if rain is None else rain  # à défaut, celle de la V1.1.6
    return table.assign(RainChance=chance)[["emission", "heure", "echeance", *fc.SCORED, "RainChance", *RAW.values()]]


def prepare(hourly):
    """Apprend les modèles de janvier 2027, et calcule les moyennes de fin 2026 dont la correction a besoin."""
    hourly = hourly[hourly.index < START]
    save(learn_all(hourly))
    ridge = pd.read_csv(v121.RIDGE, parse_dates=["emission"])
    ridge = ridge[ridge["emission"] >= HISTORY_START]
    # le rejeu s'arrête aux prévisions terminées en 2026 : on y ajoute les dernières émissions de l'année
    with ProcessPoolExecutor() as pool:
        extra = [v116.forecast(hourly, issue, pool) for issue in pd.date_range(ridge["emission"].max() + pd.Timedelta(hours=3), START - v121.HOUR, freq="3h")]
    extra = pd.concat([table for table in extra if table is not None])
    ridge = pd.concat([ridge, extra.assign(emission=pd.to_datetime(extra["emission"]))[ridge.columns]]).sort_values(["emission", "echeance"]).reset_index(drop=True)
    full = v121.regular(hourly)
    mean, _ = means(learn_all(hourly[hourly.index < LEARNED], rain=False), full, pd.DatetimeIndex(ridge["emission"].to_numpy()[::fc.POINTS]), ridge)
    table = ridge[["emission", "echeance"]].assign(emission=ridge["emission"].dt.strftime("%Y-%m-%d %H:%M"), **{column: mean[key].ravel().round(3) for key, column in RAW.items()})
    table.to_csv(HISTORY, index=False, compression={"method": "gzip", "mtime": 0})
    print(f"Modèles enregistrés ; {len(table) // fc.POINTS} émissions de fin 2026")


def main():
    """Calcule les prévisions V1.2.2 qui manquent, puis met à jour la comparaison."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--apprendre", action="store_true", help="apprend les modèles avant de prévoir")
    args = parser.parse_args()
    now, hourly = v116.now_paris(), fc.load_hourly()
    if args.apprendre:
        prepare(hourly)
    issues = [issue for issue in pd.date_range(START, min(now, END), freq="3h") if v116.path_of(issue).exists()]
    missing = [issue for issue in issues if not path_of(issue).exists()]
    models = load() if missing else None
    for issue in missing:
        table = forecast(models, hourly, issue, pd.read_csv(v116.path_of(issue)), history(issue))
        if table is None:
            continue
        path_of(issue).parent.mkdir(parents=True, exist_ok=True)
        table.assign(calcul=now.strftime("%Y-%m-%d %H:%M")).to_csv(path_of(issue), index=False)
        print(f"Prévision V1.2.2 écrite : {path_of(issue).relative_to(fc.ROOT)}")
    fc.write_chain_matrices("v122", FOLDER, v121.REPLAY)
    if issues and now <= END + pd.Timedelta(days=3):  # ensuite, le bilan de janvier est définitif
        content = v116.write_comparison(hourly, issues, now)
        print({column: (entry.get("gain"), entry.get("gain_v121"), entry.get("gain_v121_v15")) for column, entry in content.get("variables", {}).items()})


if __name__ == "__main__":
    main()
