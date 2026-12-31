"""AROME-PI (prévision immédiate de Météo-France, via Open-Meteo) à Seysses : 6 h, un pas toutes les 15 min.

Un nouveau réseau part chaque heure et arrive environ 40 min plus tard. Le dernier est enregistré dans
data/modeles/arome-pi/AAAA/MM/AAAA-MM-JJ_HHZ.csv (heure de départ UTC), avec les heures en heure de Paris.
La pluie est le cumul des 15 min qui précèdent l'heure ; les rafales, le maximum sur la même durée.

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
# maille fine (1,3 km) d'abord ; les variables qui n'y sont pas viennent de la maille de 2,5 km
MODELS = ("meteofrance_arome_france_hd_15min", "meteofrance_arome_france0025_15min")
VARIABLES = {"Temperature": "temperature_2m", "Humidity": "relative_humidity_2m", "Pressure": "pressure_msl",
             "WindStrength": "wind_speed_10m", "GustStrength": "wind_gusts_10m", "WindAngle": "wind_direction_10m",
             "Rain": "precipitation"}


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


def fetch(model, run):
    data = get("v1/forecast", latitude=LAT, longitude=LON, models=model, timezone="GMT", past_minutely_15=24,
               forecast_minutely_15=32, minutely_15=",".join(VARIABLES.values()))["minutely_15"]
    table = pd.DataFrame({name: pd.to_numeric(pd.Series(data.get(key)), errors="coerce") for name, key in VARIABLES.items()})
    table.index = pd.to_datetime(data["time"])
    return table.reindex(pd.date_range(run, periods=4 * HOURS + 1, freq="15min"))


def main():
    run = last_run(MODELS[0])
    path = OUT / f"{run:%Y}" / f"{run:%m}" / f"{run:%Y-%m-%d_%H}Z.csv"
    if path.exists():
        print(f"{path.name} : déjà enregistré")
        return
    table = fetch(MODELS[0], run)
    missing = [name for name in table if table[name].iloc[1:].isna().all()]
    if missing and last_run(MODELS[1]) == run:
        table[missing] = fetch(MODELS[1], run)[missing]
    if last_run(MODELS[0]) != run:  # un nouveau réseau est arrivé pendant le téléchargement
        print("Réseau remplacé en cours de route : on réessaiera au prochain lancement")
        return
    # au départ, les cumuls et les maxima n'existent pas encore
    table.loc[run, "Rain"] = 0.0
    if table[["Temperature", "Rain"]].iloc[1:].isna().any().any():
        print(f"{run:%d/%m %H} UTC : réseau incomplet")
        return
    table = table.round({"Temperature": 1, "Humidity": 0, "Pressure": 1, "WindStrength": 1, "GustStrength": 1, "WindAngle": 0, "Rain": 2})
    table.insert(0, "heure", table.index.tz_localize("UTC").tz_convert("Europe/Paris").strftime("%Y-%m-%d %H:%M"))
    path.parent.mkdir(parents=True, exist_ok=True)
    table.to_csv(path, index=False)
    files = sorted(OUT.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))
    (OUT / "dernier.json").write_text(json.dumps({"fichier": str(files[-1].relative_to(OUT)), "reseau": files[-1].stem[-3:]}))
    print(f"{path.name} enregistré ; absentes de la maille fine : {', '.join(missing) or 'aucune'}")


if __name__ == "__main__":
    main()
