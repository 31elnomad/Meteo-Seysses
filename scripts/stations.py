"""Stations Météo-France à moins de 50 km de Seysses, toutes les 6 minutes.

L'API « Package Observations » (version 2) garde environ 4 jours : chaque lancement relit tout et ajoute ce qui manque, même après une panne.
Les relevés sont enregistrés par journée UTC dans data/stations/AAAA/MM/AAAA-MM-JJ.csv, et les stations, avec leur distance, dans
data/stations/stations.csv. Toute station du rayon qui émet est gardée. Au bout de 30 jours, les mois terminés passent dans une release
(scripts/archive_stations.py). Pas encore utilisés par les prévisions.

La clé vient de la variable d'environnement MF_OBS ; elle n'est jamais affichée.
"""
import csv
import io
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

from metar import number, position, read, write

OUT = Path(__file__).resolve().parent.parent / "data" / "stations"
API = "https://public-api.meteofrance.fr/public/DPPaquetObs/v2/"
RADIUS = 50  # km
CLOUDS = ["31"]  # départements où chercher la nébulosité, qui n'existe qu'aux heures rondes
# colonne enregistrée : (code de l'API, facteur, décalage, décimales)
FIELDS = {
    "Temperature": ("t", 1, -273.15, 1), "DewPoint": ("td", 1, -273.15, 1), "Humidity": ("u", 1, 0, 0),
    "WindStrength": ("ff", 3.6, 0, 1), "WindAngle": ("dd", 1, 0, 0), "GustStrength": ("raf10", 3.6, 0, 1), "GustAngle": ("ddraf10", 1, 0, 0),
    "Rain": ("rr_per", 1, 0, 1), "Sunshine": ("insolh", 1, 0, 1), "Radiation": ("ray_glo01", 0.001, 0, 1),
    "Pressure": ("pmer", 0.01, 0, 1), "StationPressure": ("pres", 0.01, 0, 1), "Visibility": ("vv", 1, 0, 0),
    "Soil10": ("t_10", 1, -273.15, 1), "Soil20": ("t_20", 1, -273.15, 1), "Soil50": ("t_50", 1, -273.15, 1), "Soil100": ("t_100", 1, -273.15, 1)}
COLUMNS = ["time", "station", *FIELDS, "Cloud"]
STATION_COLUMNS = ["station", "nom", "lat", "lon", "altitude", "distance", "direction", "dernier"]


def fetch(path, key):
    """Tableau CSV de l'API, en liste de dictionnaires ; trois essais en cas de panne."""
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(API + path, headers={"apikey": key, "accept": "*/*"}), timeout=60) as response:
                return list(csv.DictReader(io.StringIO(response.read().decode("utf-8", "replace"), newline=None), delimiter=";"))
        except urllib.error.HTTPError as error:
            if error.code in (401, 403):
                raise SystemExit(f"Clé MF_OBS refusée ({error.code}) : abonnement ou date de validité à vérifier sur portail-api.meteofrance.fr.") from None
            if attempt == 2:
                raise
        except OSError:
            if attempt == 2:
                raise
        time.sleep(10)


def convert(item):
    """Ligne du CSV pour un relevé : °C, %, km/h, degrés, mm, minutes de soleil, kJ/m², hPa et mètres."""
    row = {"time": f"{item['validity_time'][:10]} {item['validity_time'][11:16]}Z", "station": item["geo_id_insee"]}
    for column, (code, factor, shift, digits) in FIELDS.items():
        value = item.get(code)
        row[column] = number(float(value) * factor + shift, digits=digits) if value else ""
    return row


def nearby(listing):
    """Stations du rayon, de la plus proche à la plus lointaine."""
    found = []
    for item in listing:
        distance, direction = position(float(item["Latitude"]), float(item["Longitude"]))
        if distance <= RADIUS:
            found.append({"station": item["Id_station"], "nom": item["Nom_usuel"], "lat": item["Latitude"], "lon": item["Longitude"], "altitude": item["Altitude"],
                          "distance": f"{distance:.1f}", "direction": f"{direction:.0f}", "dernier": ""})
    return sorted(found, key=lambda station: float(station["distance"]))


def save(rows, clouds=()):
    """Ajoute les relevés aux fichiers du jour ; renvoie le nombre de nouveaux. `clouds` : nébulosité des heures rondes, {(heure, station): valeur}."""
    clouds, days, added = dict(clouds), {}, 0
    for row in rows:
        days.setdefault(row["time"][:10], {})[row["time"], row["station"]] = row
    for day, fresh in days.items():
        path = OUT / day[:4] / day[5:7] / f"{day}.csv"
        known = {(row["time"], row["station"]): row for row in read(path)}
        added += len(fresh.keys() - known.keys())
        for place, row in fresh.items():
            row["Cloud"] = clouds.get(place) or known.get(place, {}).get("Cloud", "")
        write(path, COLUMNS, [row for _, row in sorted({**known, **fresh}.items())])
    return added


def main():
    """Lit toutes les stations du rayon, puis enregistre. Une station en panne n'empêche pas les autres."""
    key = os.environ.get("MF_OBS", "").strip()
    if not key:
        raise SystemExit("MF_OBS n'est pas définie.")
    stations, rows, failed = nearby(fetch("liste-stations", key)), [], []
    known = {row["station"]: row["dernier"] for row in read(OUT / "stations.csv")}
    for station in stations:
        time.sleep(1.3)  # 50 demandes par minute au plus
        try:
            found = [convert(item) for item in fetch(f"paquet/infrahoraire-6m?id_station={station['station']}&format=csv", key)]
        except (OSError, ValueError, KeyError) as error:
            failed.append(f"{station['nom']} ({error})")
            found = []
        station["dernier"] = max([row["time"] for row in found] + [known.get(station["station"], "")])
        rows += found
    clouds = {}
    for department in CLOUDS:
        time.sleep(1.3)
        try:
            for item in fetch(f"paquet/horaire?id-departement={department}&format=csv", key):
                if item.get("n"):
                    clouds[f"{item['validity_time'][:10]} {item['validity_time'][11:16]}Z", item["geo_id_insee"]] = number(item["n"])
        except (OSError, ValueError, KeyError) as error:
            failed.append(f"nébulosité ({error})")
    if not rows:
        raise SystemExit(f"Aucun relevé reçu. {'; '.join(failed)}")
    added = save(rows, clouds)
    write(OUT / "stations.csv", STATION_COLUMNS, stations)
    print(f"{added} nouveaux relevés, {len({row['station'] for row in rows})} stations. {'Échecs : ' + '; '.join(failed) if failed else ''}")


if __name__ == "__main__":
    main()
