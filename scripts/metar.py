"""METAR des aérodromes à moins de 300 km de Seysses, pour la V1.3.1 et la future prévision immédiate (PI).

Un METAR part toutes les 30 min environ et arrive 2 à 6 min plus tard. Chaque lancement redemande au moins les
3 dernières heures, et davantage après une panne. Les messages sont enregistrés par journée UTC dans
data/metar/AAAA/MM/AAAA-MM-JJ.csv, et les aérodromes, avec leur distance, dans data/metar/stations.csv.
Aucune liste fixe : tout aérodrome du rayon qui émet est gardé. La V1.3.1, à l'essai, lit ces fichiers.

Source : aviationweather.gov (NOAA), sans clé, 30 jours d'historique au plus.

Usage : python scripts/metar.py [--heures 720]
"""
import argparse
import csv
import json
import math
import re
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "data" / "metar"
API = "https://aviationweather.gov/api/data/metar"
LAT, LON = 43.50, 1.31  # Seysses (approximatif)
RADIUS = 300  # km
WINDOW = 3  # heures par requête : environ 250 messages, l'API en renvoie 400 au plus
MAX_HOURS = 720  # l'API garde 30 jours
KNOT = 1.852  # km/h
COLUMNS = ["time", "station", "Temperature", "DewPoint", "WindAngle", "WindStrength", "GustStrength", "Pressure", "Visibility",
           "Weather", "Clouds", "raw"]
WEATHER = re.compile(r"(?:[-+]|VC)?(?:MI|BC|PR|DR|BL|SH|TS|FZ)?(?:DZ|RA|SN|SG|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PO|SQ|FC|SS|DS)*")
STATION_COLUMNS = ["station", "nom", "lat", "lon", "altitude", "distance", "direction"]


def position(lat, lon):
    """Distance (km) et direction (degrés) d'un point vu de Seysses."""
    a, b, d = math.radians(LAT), math.radians(lat), math.radians(lon - LON)
    h = math.sin((b - a) / 2) ** 2 + math.cos(a) * math.cos(b) * math.sin(d / 2) ** 2
    angle = math.atan2(math.sin(d) * math.cos(b), math.cos(a) * math.sin(b) - math.sin(a) * math.cos(b) * math.cos(d))
    return 2 * 6371 * math.asin(math.sqrt(h)), math.degrees(angle) % 360


def fetch(end):
    """Messages des 3 h qui précèdent `end`, dans un rectangle qui contient le rayon ; trois essais en cas de panne."""
    dlat = RADIUS / 111 + 0.1
    dlon = RADIUS / (111 * math.cos(math.radians(LAT + dlat))) + 0.1
    box = ",".join(f"{v:.2f}" for v in (LAT - dlat, LON - dlon, LAT + dlat, LON + dlon))
    query = urllib.parse.urlencode({"bbox": box, "format": "json", "hours": WINDOW, "date": f"{end:%Y-%m-%dT%H:%M:%SZ}"}, safe=",:")
    request = urllib.request.Request(f"{API}?{query}", headers={"User-Agent": "Meteo-Seysses (github.com/31elnomad/Meteo-Seysses)"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                body = response.read()
                return json.loads(body) if body.strip() else []  # réponse vide : aucun message
        except (OSError, ValueError):
            if attempt == 2:
                raise
            time.sleep(10)


def number(value, factor=1, digits=0):
    """Nombre arrondi et converti, ou vide s'il manque."""
    return "" if value is None else f"{float(value) * factor:.{digits}f}"


def decode(raw):
    """Grandeurs lues dans un message, sans la tendance, qui annonce les 2 h suivantes : °C, degrés, km/h, hPa (QNH) et mètres."""
    words = re.split(r" (?:NOSIG|TEMPO|BECMG|RMK)\b", f"{raw} ")[0].split()
    found, weather, clouds, clear = dict.fromkeys(COLUMNS[2:-1], ""), [], [], ""
    for word in words[2:]:
        if match := re.fullmatch(r"(\d{3}|VRB|///)P?(\d{2,3}|//)(?:GP?(\d{2,3}))?(KT|MPS)", word):
            unit = KNOT if match[4] == "KT" else 3.6
            found["WindAngle"] = match[1] if match[1] == "VRB" else "" if match[1] == "///" else number(match[1])
            found["WindStrength"] = "" if match[2] == "//" else number(match[2], unit, 1)
            found["GustStrength"] = number(match[3], unit, 1)
        elif match := re.fullmatch(r"(M?\d{2}|//)/(M?\d{2}|//)?", word):
            found["Temperature"], found["DewPoint"] = ("" if v in (None, "//") else str(int(v.replace("M", "-"))) for v in match.groups())
        elif match := re.fullmatch(r"Q(\d{4})", word):
            found["Pressure"] = number(match[1])
        elif (match := re.fullmatch(r"(\d{4})(?:NDV)?", word)) and found["Visibility"] == "":
            found["Visibility"] = 10000 if match[1] == "9999" else int(match[1])
        elif re.fullmatch(r"(FEW|SCT|BKN|OVC|VV)(\d{3}|///)(CB|TCU|///)?", word):
            clouds.append(re.sub(r"^(\D+(?:\d{3}|///))///$", r"\1", word))
        elif match := re.fullmatch(r"/{3,6}(CB|TCU)", word):  # nuage d'orage vu par le radar ou la foudre, sans couverture
            clouds.append("///" + match[1])
        elif word in ("CAVOK", "NSC", "NCD", "SKC", "CLR"):
            clear = word
            found["Visibility"] = 10000 if word == "CAVOK" else found["Visibility"]  # 10 km ou plus et aucun nuage gênant
        elif word != "VC" and WEATHER.fullmatch(word):
            weather.append(word)
    return {**found, "Weather": " ".join(weather), "Clouds": " ".join(clouds) or clear}


def parse(item):
    """Ligne du CSV pour un message : tout est lu dans le message d'origine, comme pour l'archive."""
    raw = re.sub(r"^(?:METAR|SPECI) (?:COR )?", "", " ".join(item["rawOb"].split()))
    when = datetime.fromtimestamp(item["obsTime"], timezone.utc).strftime("%Y-%m-%d %H:%MZ")
    return {"time": when, "station": item["icaoId"], **decode(raw), "raw": " ".join(item["rawOb"].split())}


def read(path):
    """Lignes d'un CSV, ou liste vide s'il n'existe pas."""
    if not path.exists():
        return []
    with path.open(encoding="utf-8", newline="") as file:
        return list(csv.DictReader(file))


def write(path, columns, rows):
    """Écrit un CSV."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, columns, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def save(items):
    """Ajoute les messages du rayon aux fichiers ; un message corrigé remplace l'ancien. Renvoie le nombre de nouveaux."""
    stations = {row["station"]: row for row in read(OUT / "stations.csv")}
    days, added = {}, 0
    for item in sorted(items, key=lambda i: i.get("receiptTime") or ""):  # le dernier reçu l'emporte
        if not item.get("rawOb") or item.get("lat") is None or item.get("lon") is None:
            continue
        distance, direction = position(item["lat"], item["lon"])
        if distance > RADIUS:
            continue
        row = parse(item)
        stations[row["station"]] = {
            "station": row["station"], "nom": (item.get("name") or "").split(",")[0], "lat": item["lat"], "lon": item["lon"],
            "altitude": number(item.get("elev")), "distance": f"{distance:.0f}", "direction": f"{direction:.0f}"}
        days.setdefault(row["time"][:10], {})[row["time"], row["station"]] = row
    for day, rows in days.items():
        path = OUT / day[:4] / day[5:7] / f"{day}.csv"
        known = {(row["time"], row["station"]): row for row in read(path)}
        added += len(rows.keys() - known.keys())
        write(path, COLUMNS, [row for _, row in sorted({**known, **rows}.items())])
    if days:
        write(OUT / "stations.csv", STATION_COLUMNS, sorted(stations.values(), key=lambda s: (int(s["distance"]), s["station"])))
    return added


def missing_hours(now):
    """Heures à redemander : depuis le dernier message enregistré, entre 3 h et 30 jours."""
    files = sorted(OUT.glob("*/*/*.csv"))
    rows = read(files[-1]) if files else []
    if not rows:
        return WINDOW
    last = datetime.strptime(rows[-1]["time"], "%Y-%m-%d %H:%MZ").replace(tzinfo=timezone.utc)
    return min(MAX_HOURS, max(WINDOW, math.ceil((now - last).total_seconds() / 3600) + 1))


def main():
    """Récupère les messages manquants, du plus ancien au plus récent, et les enregistre."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--heures", type=int, help="heures à récupérer (720 au plus) ; par défaut, depuis le dernier message")
    hours = parser.parse_args().heures
    now = datetime.now(timezone.utc)
    hours = min(MAX_HOURS, max(1, hours)) if hours else missing_hours(now)
    steps = math.ceil(hours / WINDOW)
    received = added = 0
    for step in reversed(range(steps)):
        items = fetch(now - timedelta(hours=step * WINDOW))
        if len(items) >= 400:
            print("attention : 400 messages reçus, la limite de l'API ; réduire WINDOW")
        received += len(items)
        added += save(items)
        if step:
            time.sleep(1)  # l'API accepte 100 requêtes par minute
    print(f"{hours} h demandées : {received} messages reçus, {added} nouveaux")
    if not received:
        raise SystemExit("aucun METAR reçu")


if __name__ == "__main__":
    main()
