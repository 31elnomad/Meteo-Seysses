"""Archive complète des passages AROME et ARPEGE (Météo-France, via Open-Meteo) à Seysses.

Un fichier compressé par passage : data/modeles/passages/<modèle>/AAAA/MM/AAAA-MM-JJ_HHZ.csv.gz (heure de départ UTC).
Une ligne par heure prévue (UTC), une colonne par variable : sol, couches basses et niveaux de pression.
Les valeurs sont celles du modèle, sans conversion ; une variable absente du passage n'a pas de colonne.
Les passages récents passent d'abord, les anciens sont rattrapés peu à peu, tant qu'Open-Meteo les conserve.

Lecture : pandas.read_csv(chemin, index_col="time", parse_dates=True)
Usage : python scripts/archive_modeles.py [--max N]
"""
import argparse
import gzip
import json
import time
from datetime import datetime, timezone

import pandas as pd

import modeles

OUT = modeles.OUT / "passages"
MISSING = OUT / "indisponibles.json"
FIRST = pd.Timestamp("2026-01-01")  # début du rattrapage
PAUSE = 3  # s entre deux passages : un passage compte pour environ 13 appels (limites : 600 par minute, 10 000 par jour)

HEIGHTS = (10, 20, 50, 100, 150, 200)  # m
SURFACE = [
    "temperature_2m", "relative_humidity_2m", "dew_point_2m", "apparent_temperature", "vapour_pressure_deficit",
    "pressure_msl", "surface_pressure", "precipitation", "rain", "showers", "snowfall", "weather_code", "cape",
    "cloud_cover", "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high",
    "shortwave_radiation", "direct_radiation", "diffuse_radiation", "direct_normal_irradiance", "sunshine_duration",
    "et0_fao_evapotranspiration", "wind_gusts_10m",
    *(f"wind_speed_{z}m" for z in HEIGHTS), *(f"wind_direction_{z}m" for z in HEIGHTS),
    *(f"temperature_{z}m" for z in HEIGHTS[1:]),
]
# niveaux fournis (hPa) ; les autres niveaux d'Open-Meteo sont vides pour ces deux modèles (vérifié le 31/12/2026)
LEVELS = (1000, 925, 850, 700, 600, 500, 400, 300, 250, 200, 150, 100)
ALTITUDE = [f"{name}_{level}hPa" for level in LEVELS
            for name in ("temperature", "relative_humidity", "dew_point", "cloud_cover", "wind_speed", "wind_direction",
                         "geopotential_height")]


def path_of(name, run):
    """Chemin du fichier d'un passage."""
    return OUT / name / f"{run:%Y}" / f"{run:%m}" / f"{run:%Y-%m-%d_%H}Z.csv.gz"


def fetch(name, run):
    """Toutes les variables du passage, ou None s'il manque ou s'il est vide."""
    parts = [modeles.download(run, modeles.MODELS[name]["id"], names) for names in (SURFACE, ALTITUDE)]
    if parts[0] is None:
        return None
    if parts[1] is None:
        print(f"{name} : pas de données d'altitude pour {run:%Y-%m-%d %H} UTC")
    table = pd.concat([part for part in parts if part is not None], axis=1)
    table = table.dropna(axis=1, how="all").dropna(axis=0, how="all")
    if "temperature_2m" not in table or table["temperature_2m"].count() < 24:
        return None
    table.index.name = "time"
    return table


def main():
    """Télécharge les passages manquants, des plus récents aux plus anciens, dans la limite de temps donnée."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--max", type=int, default=20, help="nombre maximal de passages par modèle et par lancement")
    parser.add_argument("--minutes", type=float, default=10, help="durée maximale, partagée entre les modèles")
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    unavailable = json.loads(MISSING.read_text()) if MISSING.exists() else {}
    now = pd.Timestamp(datetime.now(timezone.utc).replace(tzinfo=None))
    for name, model in modeles.MODELS.items():
        known = set(unavailable.get(name, []))
        last = (now - pd.Timedelta(hours=model["delay"])).floor(f"{model['step']}h")
        runs = pd.date_range(FIRST, last, freq=f"{model['step']}h")[::-1]
        todo = [run for run in runs if run.strftime("%Y-%m-%d_%H") not in known and not path_of(name, run).exists()]
        written = failures = 0
        end = time.monotonic() + 60 * args.minutes / len(modeles.MODELS)
        for run in todo[:args.max]:
            if time.monotonic() > end:
                break
            try:
                table = fetch(name, run)
            except (OSError, ValueError, KeyError) as error:  # panne, limite d'appels ou réponse illisible
                print(f"{name} : arrêt au passage {run:%Y-%m-%d %H} UTC ({error})")
                break
            time.sleep(PAUSE)
            if table is None:
                failures += 1
                if now - run >= pd.Timedelta(days=2):
                    known.add(run.strftime("%Y-%m-%d_%H"))
                if failures >= 5:  # sans doute le début de l'archive
                    break
                continue
            failures = 0
            target = path_of(name, run)
            target.parent.mkdir(parents=True, exist_ok=True)
            # mtime=0 : le même contenu donne toujours le même fichier
            target.write_bytes(gzip.compress(table.to_csv(date_format="%Y-%m-%d %H:%M").encode(), mtime=0))
            written += 1
            print(f"{name} : passage {run:%Y-%m-%d %H} UTC, {len(table)} heures, {table.shape[1]} variables")
        unavailable[name] = sorted(known)
        print(f"{name} : {written} passages archivés, {len(todo) - written} restants")
    MISSING.write_text(json.dumps(unavailable, indent=1))


if __name__ == "__main__":
    main()
