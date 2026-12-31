"""Prévisions AROME et ARPEGE (Météo-France, via Open-Meteo) à Seysses, aux mêmes émissions que nos prévisions.

Pour chaque fichier de data/previsions/ sans équivalent, télécharge le dernier passage du modèle déjà disponible
à l'heure d'émission et l'écrit dans data/modeles/<modèle>/AAAA/MM/AAAA-MM-JJ_HH.csv, avec les mêmes colonnes
que nos prévisions et le passage utilisé. Les émissions récentes passent d'abord ; les anciennes sont rattrapées
peu à peu, à chaque lancement.

Usage : python scripts/modeles.py [--max N]
"""
import argparse
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

import forecast as fc

OUT = fc.DATA / "modeles"
API = "https://single-runs-api.open-meteo.com/v1/forecast"
LAT, LON = 43.50, 1.31  # Seysses (approximatif)
# délai (h) au bout duquel un passage est supposé disponible, et intervalle (h) entre deux passages
MODELS = {
    "arome": {"id": "meteofrance_arome_france0025", "delay": 4, "step": 3},
    "arpege": {"id": "meteofrance_arpege_europe", "delay": 5, "step": 6},
}
HOURLY = ["temperature_2m", "relative_humidity_2m", "pressure_msl", "wind_speed_10m", "wind_direction_10m",
          "wind_gusts_10m", "precipitation"]
# nébulosité (%) : totale, puis nuages bas, moyens et hauts ; sans équivalent dans nos prévisions ni à la station
CLOUDS = {"CloudCover": "cloud_cover", "CloudLow": "cloud_cover_low", "CloudMid": "cloud_cover_mid", "CloudHigh": "cloud_cover_high"}
MISSING = OUT / "indisponibles.json"  # émissions sans passage archivé : on ne les redemande pas


def to_utc(issue):
    """Heure de Paris -> heure UTC."""
    local = pd.Timestamp(issue).tz_localize("Europe/Paris", ambiguous=False, nonexistent="shift_forward")
    return local.tz_convert("UTC").tz_localize(None)


def download(run, model, names=HOURLY):
    """Variables `names` du passage `run` (UTC) du modèle, ou None s'il n'est pas archivé."""
    query = urllib.parse.urlencode({"latitude": LAT, "longitude": LON, "models": model, "timezone": "GMT",
                                    "run": run.strftime("%Y-%m-%dT%H:%M"), "hourly": ",".join(names)})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(f"{API}?{query}", timeout=60) as response:
                hourly = json.load(response)["hourly"]
            table = pd.DataFrame({name: pd.to_numeric(pd.Series(hourly.get(name)), errors="coerce") for name in names})
            table.index = pd.to_datetime(hourly["time"])
            return table
        except urllib.error.HTTPError as error:
            if error.code == 400:
                return None
            if attempt == 2:
                raise
        except OSError:
            if attempt == 2:
                raise
        time.sleep(10 * (attempt + 1))


def convert(table, issue, points=fc.POINTS):
    """Mêmes grandeurs que la station : l'heure H couvre [H, H+1[."""
    hours = pd.date_range(to_utc(issue), periods=points + 1, freq="h")
    t = table.reindex(hours)
    angle = np.radians(t["wind_direction_10m"])
    t["u"], t["v"] = t["wind_speed_10m"] * np.sin(angle), t["wind_speed_10m"] * np.cos(angle)

    def mean(name):  # valeurs instantanées -> moyenne de l'heure
        """Moyenne de l'heure à partir des valeurs de début et de fin."""
        values = t[name].to_numpy()
        return (values[:-1] + values[1:]) / 2

    def after(name):  # pluie et rafales portent sur l'heure qui précède l'échéance du modèle
        """Valeur de l'heure qui se termine : pluie et rafales."""
        return t[name].to_numpy()[1:]

    out = pd.DataFrame({
        "emission": issue.strftime("%Y-%m-%d %H:%M"),
        "heure": pd.date_range(issue, periods=points, freq="h").strftime("%Y-%m-%d %H:%M"),
        "echeance": range(points),
        "Temperature": mean("temperature_2m"), "Humidity": mean("relative_humidity_2m"),
        "Pressure": mean("pressure_msl"), "WindStrength": mean("wind_speed_10m"),
        "GustStrength": after("wind_gusts_10m"), "Rain": after("precipitation"),
    })
    if out.isna().any().any():
        return None
    out = out.round(1)
    out["WindAngle"] = np.degrees(np.arctan2(mean("u"), mean("v"))).round().astype(int) % 360
    return out


def add_clouds(result, table, issue):
    """Ajoute la nébulosité du passage, en moyenne horaire ; case vide si elle manque."""
    hours = pd.date_range(to_utc(issue), periods=len(result) + 1, freq="h")
    for column, name in CLOUDS.items():
        values = table[name].reindex(hours).to_numpy() if name in table else np.full(len(hours), np.nan)
        result[column] = pd.Series((values[:-1] + values[1:]) / 2, index=result.index).round().astype("Int64")
    return result


def fill_clouds():
    """Complète les fichiers écrits avant l'ajout de la nébulosité, à partir des passages archivés en entier."""
    done = 0
    for name in MODELS:
        for path in (OUT / name).glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"):
            with path.open() as file:
                if "CloudCover" in file.readline():
                    continue
            result = pd.read_csv(path)
            run = pd.Timestamp(result["passage"].iloc[0].replace(" UTC", ""))
            archive = OUT / "passages" / name / f"{run:%Y}" / f"{run:%m}" / f"{run:%Y-%m-%d_%H}Z.csv.gz"
            if archive.exists():
                table = pd.read_csv(archive, index_col="time", parse_dates=True)
                add_clouds(result, table, pd.Timestamp(result["emission"].iloc[0])).to_csv(path, index=False)
                done += 1
    print(f"nébulosité ajoutée à {done} prévisions")


def fetch(name, issue):
    """Prévision du dernier passage disponible à l'émission ; à défaut, d'un des deux passages précédents."""
    model = MODELS[name]
    last = (to_utc(issue) - pd.Timedelta(hours=model["delay"])).floor(f"{model['step']}h")
    for back in range(3):
        run = last - pd.Timedelta(hours=back * model["step"])
        table = download(run, model["id"], [*HOURLY, *CLOUDS.values()])
        result = convert(table, issue) if table is not None else None
        if result is not None:
            result.insert(1, "passage", run.strftime("%Y-%m-%d %H:%M UTC"))
            return add_clouds(result, table, issue)
    return None


def main():
    """Télécharge les prévisions AROME et ARPEGE qui manquent, des plus récentes aux plus anciennes."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--max", type=int, default=60, help="nombre maximal d'émissions par modèle et par lancement")
    parser.add_argument("--minutes", type=float, default=10, help="durée maximale, partagée entre les modèles")
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    unavailable = json.loads(MISSING.read_text()) if MISSING.exists() else {}
    now = datetime.now(ZoneInfo("Europe/Paris")).replace(tzinfo=None)
    issues = sorted(fc.OUT.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"), reverse=True)
    for name in MODELS:
        known = set(unavailable.get(name, []))
        todo = [p for p in issues if p.stem not in known and not (OUT / name / p.relative_to(fc.OUT)).exists()]
        written = failures = 0
        end = time.monotonic() + 60 * args.minutes / len(MODELS)
        for path in todo[:args.max]:
            if time.monotonic() > end:
                break
            issue = pd.Timestamp(datetime.strptime(path.stem, "%Y-%m-%d_%H"))
            try:
                result = fetch(name, issue)
            except (OSError, ValueError, KeyError) as error:  # panne, limite d'appels ou réponse illisible
                print(f"{name} : arrêt à {issue} ({error})")
                break
            if result is None:
                failures += 1
                if (now - issue).days >= 2:
                    known.add(path.stem)
                if failures >= 5:  # sans doute le début de l'archive
                    break
                continue
            failures = 0
            target = OUT / name / path.relative_to(fc.OUT)
            target.parent.mkdir(parents=True, exist_ok=True)
            result.to_csv(target, index=False)
            written += 1
            time.sleep(0.5)
        unavailable[name] = sorted(known)
        print(f"{name} : {written} prévisions écrites, {len(todo) - written} restantes")
    MISSING.write_text(json.dumps(unavailable, indent=1))
    fill_clouds()


if __name__ == "__main__":
    main()
