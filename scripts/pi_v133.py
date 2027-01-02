"""PI V1.3.3, en double : la prévision immédiate avec les METAR et les stations proches. Un départ par heure, 6 h, un pas de 15 min.

Même partage que la V1.3.3 (scripts/forecast_v133.py) :
  température, humidité, pression, rafales   moyenne d'une régression, d'un arbre boosté et de 8 réseaux de neurones, qui reçoivent les
                                             variables de la PI V1.2.2 (scripts/pi_doubles.py) et celles des voisins ;
  vent et direction                          PI V1.2.2, ou PI V1.3.1 si elle manque ;
  pluie, risque, nuages et temps             PI V1.3.1.
Le METAR et le relevé des stations de l'heure du départ servent : la PI part donc après leur arrivée, vers H+10 à H+15.

Usage : python scripts/pi_v133.py                      (départs des dernières 24 h qui manquent ; demande lightgbm)
        python scripts/pi_v133.py --apprendre ARCHIVE  (demande aussi torch ; --avant DATE comme la V1.3.3)
        python scripts/pi_v133.py --rejeu ARCHIVE N    (trimestre N de 2026, 1 à 4 : data/previsions/pi/v1-3-3/rejeu-N.npz)
        python scripts/pi_v133.py --noter              (note le 4e trimestre, comme la PI V1.3.2)
"""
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
import forecast_v131 as v131
import forecast_v133 as v133
import pi_doubles as doubles
import pi_station as pi
import pi_v131
import pi_v132
import voisins

NAME = "v1-3-3"
FOLDER = pi.OUT / NAME
MODELS, LATEST, RESULT = FOLDER / "modeles", FOLDER / "derniere.json", FOLDER / "comparaison.json"
KEYS, STEPS = v133.KEYS, pi.STEPS
FIRST, PATIENCE = doubles.FIRST, pd.Timedelta(minutes=40)  # au-delà, on part même si des stations manquent
MOST = 6  # départs calculés au plus par lancement
TAIL = 60 * 24 * 4  # quarts d'heure de relevés gardés pour un départ


def with_neighbours(d, other):
    """Ajoute les voisins aux variables de l'arbre (state) et du réseau (recent)."""
    d.state, d.recent = pd.concat([d.state, other], axis=1), pd.concat([d.recent, other], axis=1)
    return d


def neighbours(d, tables, messages, places, airports):
    """Variables des voisins, une ligne par départ (UTC)."""
    own = {"T": d.now["T"].to_numpy(), "D": v121.dew_point(d.now["T"], d.now["H"]).to_numpy(), "P": d.now["P"].to_numpy()}
    return voisins.inputs(tables, messages, d.index, d.index, own, places, airports)


# --- régression ---
def ridge_learn(job):
    """Une échéance, apprise sur les départs d'avant `last` : centre, largeur et poids de chaque heure de départ (UTC)."""
    d, other, step, last = job
    x, lines = doubles.design(d, step), np.arange(len(d.index))
    y = np.column_stack([d.target[key][:, step - 1] for key in KEYS])
    good = ~np.isnan(x).any(axis=1) & (lines >= FIRST) & (lines <= last - (step + 3) // 4)
    center, width = x[good].mean(axis=0), x[good].std(axis=0)
    width[~(width > 1e-9)] = 1
    seasonal, weights = essai.by_season((x - center) / width, d.target_time(step)), []
    good &= ~np.isnan(y).any(axis=1)
    for hour in range(24):
        away = np.abs(d.hours - hour)
        near = good & (np.minimum(away, 24 - away) <= 1)
        weights.append(v133.ridge_group(seasonal[near], other[near], y[near]))
    return center, width, np.array(weights)


def ridge_predict(models, d, other, lines):
    """Prévisions de la régression : {paramètre : départs x échéances}."""
    out = np.empty((len(lines), STEPS, len(KEYS)))
    for step in range(1, STEPS + 1):
        x = (doubles.design(d, step)[lines] - models["center"][step - 1]) / models["width"][step - 1]
        rows = np.column_stack([np.ones(len(lines)), essai.by_season(x, d.target_time(step)[lines]), other[lines]])
        out[:, step - 1] = np.einsum("ij,ijk->ik", rows, models["weights"][step - 1][d.hours[lines]])
    return {key: out[:, :, k] for k, key in enumerate(KEYS)}


# --- apprentissage ---
def learn_one(job):
    """Un modèle dans son propre processus : arbre d'un paramètre, ou réseau."""
    kind, d, *rest = job
    return {"arbre": doubles.tree_fit, "reseau": doubles.net_fit}[kind](d, *rest)


def learn(d, other, medians, places, airports, last, pool):
    """Apprend tout sur ce qui était observé au départ numéro `last`."""
    center, width = other.mean().to_numpy(), np.array(other.std(ddof=0))
    width[~(width > 1e-9)] = 1
    scaled = (other.to_numpy(dtype=float) - center) / width
    networks = [pool.submit(learn_one, ("reseau", d, last, seed, *net)) for net in v121.NETS for seed in range(4)]
    trees = {key: pool.submit(learn_one, ("arbre", d, key, last)) for key in KEYS}
    ridge = list(pool.map(ridge_learn, [(d, scaled, step, last) for step in range(1, STEPS + 1)]))
    return {"ridge": {"center": np.array([part[0] for part in ridge]), "width": np.array([part[1] for part in ridge]), "weights": np.array([part[2] for part in ridge]), "other_center": center, "other_width": width},
            "arbres": {key: job.result() for key, job in trees.items()}, "reseaux": [job.result() for job in networks], "infos": v133.infos(places, airports, medians, d.index[last])}


def prepare(table, archive):
    """Variables de tous les départs, à partir des archives."""
    d = doubles.Data(table)
    tables, messages = voisins.history(archive), v131.messages(v131.read_files(archive=archive))
    places, airports = voisins.nearby(tables), voisins.complete(messages, d.index)
    other, medians = v133.ready(neighbours(d, tables, messages, places, airports))
    return with_neighbours(d, other), other, medians, places, airports


def apply(models, d, other, lines):
    """Moyenne des trois méthodes : {paramètre : départs x échéances}."""
    notes = models["ridge"]
    ridge = ridge_predict(notes, d, (other.to_numpy(dtype=float) - notes["other_center"]) / notes["other_width"], lines)
    network = doubles.net_predict(models["reseaux"], d, lines)
    return {key: (ridge[key] + doubles.tree_predict(models["arbres"][key], d, lines, key) + network[key]) / 3 for key in KEYS}


# --- prévision ---
def forecast(models, table, tables, messages, issue, now):
    """Les quatre grandeurs d'un départ ({paramètre : 1 x 24}), ou None s'il faut attendre. Rien après le départ n'est lu."""
    notes, past = models["infos"], table[table.index <= issue].iloc[-TAIL:]
    d, messages = doubles.Data(past), messages[messages.index <= issue]
    line = np.array([len(d.index) - 1])
    if np.isnan(d.base[line]).any() or past.iloc[-1][["T", "P", "W"]].isna().any():
        return None
    tables = {name: values[values.index <= issue] for name, values in tables.items()}
    fresh = issue in tables["T"].index and tables["T"].loc[issue].notna().sum() >= 0.5 * len(notes["stations"])
    fresh &= messages.loc[messages.index == issue, "station"].nunique() >= 0.5 * len(notes["aerodromes"])
    if not fresh and now - issue < PATIENCE:
        return None  # les relevés de l'heure ne sont pas encore tous là
    here = neighbours_of_last(d, tables, messages, notes)
    if here[[f"{name}T" for name in notes["aerodromes"]]].isna().to_numpy().mean() > 0.5:
        return None
    other, _ = v133.ready(here, pd.Series(notes["habituel"]))
    other = pd.DataFrame(np.repeat(other.to_numpy(), len(d.index), axis=0), index=d.index, columns=other.columns)
    return apply(models, with_neighbours(d, other), other, line)


def neighbours_of_last(d, tables, messages, notes):
    """Variables des voisins pour le dernier départ seulement."""
    last = d.index[-1:]
    own = {"T": d.now["T"].to_numpy()[-1:], "D": v121.dew_point(d.now["T"], d.now["H"]).to_numpy()[-1:], "P": d.now["P"].to_numpy()[-1:]}
    return voisins.inputs(tables, messages, last, last, own, pd.DataFrame(notes["stations"]), notes["aerodromes"])


def combined(found, wind, metar):
    """Met tout au format des PI. La 1re ligne, observée, et les autres colonnes viennent de la PI V1.3.1 ; `wind` : la PI qui donne le vent."""
    out = metar.copy()
    for column in ("WindStrength", "WindAngle"):
        out[column] = wind[column].to_numpy()
    for key, digits in (("T", 1), ("H", 0), ("P", 1), ("G", 1)):
        out[pi.COLUMNS[key]] = np.concatenate([[out[pi.COLUMNS[key]].iloc[0]], np.round(found[key][0], digits)])
    out["Humidity"] = out["Humidity"].clip(0, 100)
    out["GustStrength"] = np.maximum(out["GustStrength"], out["WindStrength"])
    return out


def run(now):
    """Calcule les départs qui manquent, les plus récents d'abord."""
    wanted = pi.missing(now, folder=NAME)[::-1][:MOST]
    chains = {folder: doubles.read_all(folder) for folder in (pi_v131.NAME, "v1-2-2")} if wanted else {}
    wanted = [issue for issue in wanted if pi.name_of(issue) in chains[pi_v131.NAME] and (pi.name_of(issue) in chains["v1-2-2"] or now - issue > PATIENCE)]
    if not wanted:
        return
    models, table, tables, messages, done = v133.load(MODELS), pi.load(), voisins.live(), v131.messages(v131.read_files(days=5)), []
    for issue in wanted:
        found, name = forecast(models, table, tables, messages, issue, now), pi.name_of(issue)
        print(f"PI V1.3.3, {name} : {'relevés absents' if found is None else 'calculée'}", flush=True)
        if found is None:
            continue
        metar = chains[pi_v131.NAME][name].reset_index(drop=True)
        out = combined(found, chains["v1-2-2"].get(name, metar), metar).assign(calcul=now.tz_convert(pi.PARIS).strftime("%Y-%m-%d %H:%M"))
        pi.save(out, issue, NAME)
        done.append((name, out))
    if done:
        name, out = max(done, key=lambda item: item[0])
        if not LATEST.exists() or json.loads(LATEST.read_text())["depart"] <= name:
            LATEST.write_text(json.dumps({"depart": name, "lignes": json.loads(out.drop(columns=["depart", "calcul"]).to_json(orient="records"))}, separators=(",", ":")))
        update("direct", pi_v131.live(table, pi.inputs(table), {"v132": pi_v132.NAME, "v133": NAME}))


def update(part, value):
    """Remplace une partie de la comparaison (« rejeu » ou « direct »)."""
    content = json.loads(RESULT.read_text()) if RESULT.exists() else {}
    RESULT.write_text(json.dumps({**content, part: value}, separators=(",", ":"), allow_nan=False))


# --- rejeu de 2026 ---
def replay(archive, quarter, pool):
    """Rejoue un trimestre : tout est appris sur ce qui le précède."""
    table = pi.load()
    table = table[table.index <= pd.Timestamp("2026-12-31 23:00", tz="UTC")]
    d, other, medians, places, airports = prepare(table, archive)
    lines = np.flatnonzero((d.index.year == 2026) & (d.index.quarter == quarter))
    found = apply(learn(d, other, medians, places, airports, lines[0], pool), d, other, lines)
    FOLDER.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(FOLDER / f"rejeu-{quarter}.npz", **{key: value.astype("float32") for key, value in found.items()}, **{f"vu-{key}": d.target[key][lines].astype("float32") for key in pi.COLUMNS})


def note():
    """Erreurs d'octobre à décembre 2026, sur les mêmes départs que la PI V1.3.2."""
    with np.load(FOLDER / "rejeu-4.npz") as file:
        found = dict(file)
    known = json.loads(pi_v132.RESULT.read_text())["rejeu"]
    late = slice(len(found["T"]) - known["departs"], None)
    for key in KEYS:
        mine = doubles.scores({"v133": {name: found[key][late] for name in pi.COLUMNS}}, {name: found[f"vu-{name}"][late] if name == key else np.full_like(found[key][late], np.nan) for name in pi.COLUMNS})
        known["scores"][pi.COLUMNS[key]]["v133"] = mine[pi.COLUMNS[key]]["v133"]
    known["scores"]["WindStrength"]["v133"], known["scores"]["Rain"]["v133"] = known["scores"]["WindStrength"]["v122"], known["scores"]["Rain"]["v131"]
    update("rejeu", known)


def main():
    """Prévision, apprentissage ou rejeu, selon l'option."""
    option = sys.argv[1] if len(sys.argv) > 1 else ""
    if option == "--noter":
        note()
    elif option:
        with ProcessPoolExecutor() as pool:
            if option == "--rejeu":
                replay(sys.argv[2], int(sys.argv[3]), pool)
            else:
                table, before = pi.load(), v133.option("--avant")
                table = table if before is None else table[table.index < v133.moments([before])[0]]
                d, other, medians, places, airports = prepare(table, sys.argv[2])
                v133.save(learn(d, other, medians, places, airports, len(d.index) - 1, pool), MODELS)
    else:
        run(pd.Timestamp.now("UTC"))


if __name__ == "__main__":
    main()
