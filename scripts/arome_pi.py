"""AROME-PI (prévision immédiate de Météo-France, via Open-Meteo) à Seysses : 6 h, un pas toutes les 15 min.

Un nouveau réseau part chaque heure et arrive environ 40 min plus tard. Le dernier est enregistré dans
data/modeles/arome-pi/AAAA/MM/AAAA-MM-JJ_HHZ.csv (heure de départ UTC), avec les heures en heure de Paris.
La pluie est le cumul des 15 min qui précèdent l'heure ; les rafales, le maximum sur la même durée.
La pression n'existe pas dans ce modèle.

Usage : python scripts/arome_pi.py
"""
import json
import time
import urllib.parse
import urllib.request
from pathlib import Path

import pandas as pd

OUT = Path(__file__).resolve().parent.parent / "data" / "modeles" / "arome-pi"
API = "https://api.open-meteo.com"
LAT, LON = 43.50, 1.31  # Seysses (approximatif)
HOURS = 6
MODEL = "meteofrance_arome_france_hd_15min"  # maille de 1,3 km
WIND = "meteofrance_seamless"  # le vent d'AROME-PI n'est fourni qu'à 2,5 km, par cet assemblage
WIND_MODEL = "meteofrance_arome_france0025_15min"  # réseau correspondant, dans les métadonnées
VARIABLES = {"Temperature": "temperature_2m", "Humidity": "relative_humidity_2m", "GustStrength": "wind_gusts_10m", "Rain": "precipitation"}
WIND_VARIABLES = {"WindStrength": "wind_speed_10m", "WindAngle": "wind_direction_10m"}


def get(path, **params):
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
    data = get("v1/forecast", latitude=LAT, longitude=LON, models=model, timezone="GMT", past_minutely_15=24,
               forecast_minutely_15=32, minutely_15=",".join(variables.values()))["minutely_15"]
    table = pd.DataFrame({name: pd.to_numeric(pd.Series(data.get(key)), errors="coerce") for name, key in variables.items()})
    table.index = pd.to_datetime(data["time"])
    return table.reindex(pd.date_range(run, periods=4 * HOURS + 1, freq="15min"))


def main():
    run = last_run(MODEL)
    path = OUT / f"{run:%Y}" / f"{run:%m}" / f"{run:%Y-%m-%d_%H}Z.csv"
    if path.exists():
        print(f"{path.name} : déjà enregistré")
        return
    table = fetch(MODEL, VARIABLES, run)
    if last_run(WIND_MODEL) == run:
        table = table.join(fetch(WIND, WIND_VARIABLES, run))
    if last_run(MODEL) != run:  # un nouveau réseau est arrivé pendant le téléchargement
        print("Réseau remplacé en cours de route : on réessaiera au prochain lancement")
        return
    if len(table.columns) < 6 or table.iloc[1:].isna().any().any():
        print(f"{run:%d/%m %H} UTC : réseau incomplet, on réessaiera au prochain lancement")
        return
    table = table.round({"Temperature": 1, "Humidity": 0, "GustStrength": 1, "Rain": 2, "WindStrength": 1, "WindAngle": 0})
    table.insert(0, "heure", table.index.tz_localize("UTC").tz_convert("Europe/Paris").strftime("%Y-%m-%d %H:%M"))
    path.parent.mkdir(parents=True, exist_ok=True)
    table.to_csv(path, index=False)
    files = sorted(OUT.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))
    (OUT / "dernier.json").write_text(json.dumps({"fichier": str(files[-1].relative_to(OUT)), "reseau": files[-1].stem[-3:]}))
    print(f"{path.name} enregistré")


if __name__ == "__main__":
    main()
