"""PI V1.3.2, à l'essai : la PI V1.2.2, corrigée par ce que les METAR apportent (PI V1.3.1 − PI V1.1.1), comme la V1.3.2.

Calculée dès que les trois autres PI d'un départ existent. Mêmes fichiers que la PI V1.3.1, dans data/previsions/pi/v1-3-2/.
Usage : python scripts/pi_v132.py                  (départs des dernières 24 h qui manquent)
        python scripts/pi_v132.py --regler REJEU   (REJEU : .npz des PI rejouées de juillet à décembre 2026, clés « version/grandeur »)
"""
import json
import sys

import numpy as np
import pandas as pd

import forecast_v132 as v132
import pi_doubles as doubles
import pi_station as pi
import pi_v131

NAME = "v1-3-2"
FOLDER = pi.OUT / NAME
LATEST, RESULT = FOLDER / "derniere.json", FOLDER / "comparaison.json"
MIDDLE, CHECK = pd.Timestamp("2026-10-01", tz="UTC"), pd.Timestamp("2026-10-02", tz="UTC")  # fin du réglage, début de la vérification
BANDS = ((1, 4), (5, 12), (13, 24))  # quarts d'heure : 1re heure, 2 à 3 h, 4 à 6 h
SOURCES = ("", "v1-2-2", pi_v131.NAME)  # PI V1.1.1, V1.2.2 et V1.3.1


def combined(tables, doses):
    """PI V1.3.2 d'un départ ; la 1re ligne, observée, est celle de la PI V1.2.2."""
    steps = np.arange(pi.STEPS + 1)
    out = v132.combine(*tables, doses, steps, BANDS)
    for column in v132.CORRECTED:
        out.loc[out.index[0], column] = tables[1][column].iloc[0]
    return out


def run(now):
    """Calcule les départs qui manquent, dès que les trois autres PI existent."""
    wanted = [pi.name_of(issue) for issue in pi.missing(now, folder=NAME)]
    chains = [doubles.read_all(folder) for folder in SOURCES] if wanted else []
    doses, done = json.loads(v132.DOSES.read_text())["pi"], False
    for name in wanted:
        if not all(name in chain and len(chain[name]) == pi.STEPS + 1 for chain in chains):
            continue
        out = combined([chain[name].reset_index(drop=True) for chain in chains], doses).assign(calcul=now.tz_convert(pi.PARIS).strftime("%Y-%m-%d %H:%M"))
        pi.save(out, pd.Timestamp(f"{name[:10]} {name[11:13]}:00", tz="UTC"), NAME)
        LATEST.write_text(json.dumps({"depart": name, "lignes": json.loads(out.drop(columns=["depart", "calcul"]).to_json(orient="records"))}, separators=(",", ":")))
        print(f"PI V1.3.2 : {name} calculée")
        done = True
    if done:
        table = pi.load()
        update("direct", pi_v131.live(table, pi.inputs(table), {"v132": NAME}))


def update(part, value):
    """Remplace une partie de la comparaison (« rejeu » ou « direct »)."""
    content = json.loads(RESULT.read_text()) if RESULT.exists() else {}
    RESULT.write_text(json.dumps({**content, part: value}, separators=(",", ":"), allow_nan=False))


def tune(path):
    """Règle les dosages sur juillet à décembre 2026, et juge la PI sur octobre à décembre avec ceux de juillet à septembre."""
    with np.load(path) as file:
        found = {}
        for name in file.files:
            version, key = name.split("/")
            found.setdefault(version, {})[key] = file[name]
    truth = found.pop("obs")
    rows, steps = len(truth["T"]), np.tile(np.arange(1, pi.STEPS + 1), (len(truth["T"]), 1))
    issues = pd.date_range("2026-12-31 23:00", periods=rows, freq="-1h", tz="UTC")[::-1]
    early, late, doses = np.asarray(issues < MIDDLE), np.asarray(issues >= CHECK), {"pi": {}, "pi_juillet_septembre": {}}
    for column in v132.CORRECTED:
        key = next(key for key, name in pi.COLUMNS.items() if name == column)
        gap, change = truth[key] - found["v122"][key], found["v131"][key] - found["v111"][key]
        for part, chosen in (("pi", np.ones(rows, dtype=bool)), ("pi_juillet_septembre", early)):
            doses[part][column] = v132.fit(np.where(chosen[:, None], gap, np.nan).ravel(), change.ravel(), steps.ravel(), BANDS)
    v132.DOSES.write_text(json.dumps({**json.loads(v132.DOSES.read_text()), **doses}, indent=1))
    new = {key: found["v122"][key] for key in "WG"} | {"R": found["v131"]["R"]}
    for column in v132.CORRECTED:
        key = next(key for key, name in pi.COLUMNS.items() if name == column)
        new[key] = found["v122"][key] + v132.doses_of(doses["pi_juillet_septembre"][column], steps, BANDS) * (found["v131"][key] - found["v111"][key])
    new["H"] = np.clip(new["H"], 0, 100)
    FOLDER.mkdir(parents=True, exist_ok=True)
    chains = {**{name: found[name] for name in ("v111", "v116", "v122", "v131")}, "v132": new, "persistance": found["persistance"]}
    update("rejeu", {"departs": int(late.sum()), "scores": doubles.scores({name: {key: values[key][late] for key in pi.COLUMNS} for name, values in chains.items()}, {key: truth[key][late] for key in pi.COLUMNS})})


def main():
    """Prévision ou réglage, selon l'option."""
    if "--regler" in sys.argv:
        tune(sys.argv[2])
    else:
        run(pd.Timestamp.now("UTC"))


if __name__ == "__main__":
    main()
