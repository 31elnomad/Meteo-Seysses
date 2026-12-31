"""AROME-PI (prévision immédiate de Météo-France, via Open-Meteo) à Seysses : 6 h, un pas toutes les 15 min.

Un nouveau réseau part chaque heure et arrive environ 40 min plus tard. Le dernier est enregistré dans
data/modeles/arome-pi/AAAA/MM/AAAA-MM-JJ_HHZ.csv (heure de départ UTC), avec les heures en heure de Paris.
La pluie est le cumul des 15 min qui précèdent l'heure ; les rafales, le maximum sur la même durée.
La pression n'existe pas dans ce modèle.

Usage : python scripts/arome_pi.py
"""
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import pandas as pd

OUT = Path(__file__).resolve().parent.parent / "data" / "modeles" / "arome-pi"
API = "https://api.open-meteo.com"
OLD_API = "https://single-runs-api.open-meteo.com/v1/forecast"
LAT, LON = 43.50, 1.31  # Seysses (approximatif)
HOURS = 6
MODEL = "meteofrance_arome_france_hd_15min"  # maille de 1,3 km
WIND = "meteofrance_seamless"  # le vent d'AROME-PI n'est fourni qu'à 2,5 km, par cet assemblage
WIND_MODEL = "meteofrance_arome_france0025_15min"  # réseau correspondant, dans les métadonnées
VARIABLES = {"Temperature": "temperature_2m", "Humidity": "relative_humidity_2m", "GustStrength": "wind_gusts_10m", "Rain": "precipitation",
             "CloudLow": "cloud_cover_low"}  # seul étage de nuages fourni par AROME-PI
WIND_VARIABLES = {"WindStrength": "wind_speed_10m", "WindAngle": "wind_direction_10m"}


def get(path, **params):
    """Interroge Open-Meteo et renvoie sa réponse ; trois essais en cas de panne."""
    url = f"{API}/{path}" + (f"?{urllib.parse.urlencode(params, safe=',')}" if params else "")
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=60) as response:
                return json.load(response)
        except OSError:
            if attempt == 2:
                raise
            time.sleep(10)


def last_run(model):
    """Heure de départ (UTC) du dernier réseau publié."""
    return pd.Timestamp(get(f"data/{model}/static/meta.json")["last_run_initialisation_time"], unit="s")


def fetch(model, variables, run):
    """Variables d'un modèle toutes les 15 min, sur les 6 h qui suivent le départ du réseau."""
    data = get("v1/forecast", latitude=LAT, longitude=LON, models=model, timezone="GMT", past_minutely_15=24,
               forecast_minutely_15=32, minutely_15=",".join(variables.values()))["minutely_15"]
    table = pd.DataFrame({name: pd.to_numeric(pd.Series(data.get(key)), errors="coerce") for name, key in variables.items()})
    table.index = pd.to_datetime(data["time"])
    return table.reindex(pd.date_range(run, periods=4 * HOURS + 1, freq="15min"))


def fetch_old(run):
    """Réseau passé, s'il a été gardé par Open-Meteo (un toutes les 3 h : 0, 3, 6, … 21 h UTC), sinon None."""
    names = {**VARIABLES, **WIND_VARIABLES}
    parts = []
    for model, variables in ((MODEL, VARIABLES), (WIND, WIND_VARIABLES)):
        query = urllib.parse.urlencode({"latitude": LAT, "longitude": LON, "models": model, "timezone": "GMT", "forecast_days": 2,
                                        "run": f"{run:%Y-%m-%dT%H:%M}", "minutely_15": ",".join(variables.values())}, safe=",")
        try:
            with urllib.request.urlopen(f"{OLD_API}?{query}", timeout=60) as response:
                data = json.load(response)["minutely_15"]
        except urllib.error.HTTPError:
            return None
        part = pd.DataFrame({name: pd.to_numeric(pd.Series(data.get(key)), errors="coerce") for name, key in variables.items()})
        part.index = pd.to_datetime(data["time"])
        parts.append(part.reindex(pd.date_range(run, periods=4 * HOURS + 1, freq="15min")))
    return pd.concat(parts, axis=1)[list(names)]


def path_of(run):
    """Chemin du fichier d'un réseau."""
    return OUT / f"{run:%Y}" / f"{run:%m}" / f"{run:%Y-%m-%d_%H}Z.csv"


def save(run, table):
    """Enregistre un réseau s'il est complet."""
    needed = None if table is None else table.drop(columns="CloudLow", errors="ignore")  # la nébulosité peut manquer
    if needed is None or len(needed.columns) < 6 or needed.iloc[1:].isna().any().any():
        print(f"{run:%d/%m %H} UTC : réseau absent ou incomplet")
        return
    table = table.round({"Temperature": 1, "Humidity": 0, "GustStrength": 1, "Rain": 2, "WindStrength": 1, "WindAngle": 0, "CloudLow": 0})
    table.insert(0, "heure", table.index.tz_localize("UTC").tz_convert("Europe/Paris").strftime("%Y-%m-%d %H:%M"))
    path_of(run).parent.mkdir(parents=True, exist_ok=True)
    table.to_csv(path_of(run), index=False)
    print(f"{path_of(run).name} enregistré", flush=True)


def main():
    """Enregistre le dernier réseau, rattrape ceux qui manquent et met à jour la liste du mois."""
    run = last_run(MODEL)
    if path_of(run).exists():
        print(f"{path_of(run).name} : déjà enregistré")
    else:
        table = fetch(MODEL, VARIABLES, run)
        if last_run(WIND_MODEL) == run:
            table = table.join(fetch(WIND, WIND_VARIABLES, run))
        if last_run(MODEL) == run:  # sinon, un nouveau réseau est arrivé pendant le téléchargement
            save(run, table)
    # réseaux manqués depuis 36 h, parmi ceux qu'Open-Meteo conserve
    for back in range(1, 37):
        old = run - pd.Timedelta(hours=back)
        if old.hour % 3 == 0 and not (path_of(old).exists() and "CloudLow" in path_of(old).read_text()[:200]):
            try:
                save(old, fetch_old(old))
            except OSError as error:  # le dernier réseau est déjà enregistré : on n'échoue pas pour un ancien
                print(f"{old:%d/%m %H} UTC : {error}")
    (OUT / "dernier.json").unlink(missing_ok=True)  # remplacé par les listes mensuelles
    # liste des réseaux de chaque mois récent, lue par la page Prévision
    for folder in {path_of(run).parent, path_of(run - pd.Timedelta(hours=36)).parent}:
        if folder.exists():
            (folder / "index.json").write_text(json.dumps(sorted(p.stem for p in folder.glob("*.csv"))))


if __name__ == "__main__":
    main()
