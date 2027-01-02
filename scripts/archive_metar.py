"""Archive des METAR depuis juin 2023, pour l'entraînement de la future prévision immédiate (PI).

Mêmes terrains (data/metar/stations.csv), mêmes colonnes et même décodage que scripts/metar.py. Un fichier compressé par année UTC, metar-AAAA.csv.gz, dans le dossier indiqué. Ces fichiers ne vont pas dans
le dépôt : l'automatisme archive-metar.yml les joint à la release « archive-metar ». bilan.csv compte les messages.

Source : Iowa Environmental Mesonet (mesonet.agron.iastate.edu), sans clé.

Usage : python scripts/archive_metar.py DOSSIER [--debut 2023-06-19] [--fin AAAA-MM-JJ, non comprise] [--stations LFBO,LFBA]
"""
import argparse
import csv
import gzip
import io
import time
import urllib.parse
import urllib.request
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import metar

API = "https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py"
START = date(2023, 6, 19)  # premier relevé de la station
PAUSE = 3  # secondes entre deux requêtes


def item(station, valid, raw):
    """Message de l'archive au format de l'API en direct, que lit metar.parse."""
    return {"icaoId": station, "obsTime": datetime.strptime(valid, "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc).timestamp(), "rawOb": raw}


def fetch(station, start, end):
    """Messages d'un terrain entre deux dates ; cinq essais, de plus en plus espacés, si le service est chargé."""
    query = urllib.parse.urlencode([("station", station), ("data", "metar"), ("tz", "UTC"), ("format", "onlycomma"), ("latlon", "no"), ("missing", "empty"),
                                    ("report_type", 3), ("report_type", 4), ("sts", f"{start}T00:00Z"), ("ets", f"{end}T00:00Z")])
    request = urllib.request.Request(f"{API}?{query}", headers={"User-Agent": "Meteo-Seysses (github.com/31elnomad/Meteo-Seysses)"})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request, timeout=180) as response:
                text = response.read().decode("utf-8", "replace")
            if not text.startswith("station,valid,metar"):
                raise OSError(f"réponse inattendue : {text[:80]!r}")
            return [row for row in csv.DictReader(io.StringIO(text)) if row["metar"]]
        except OSError:
            if attempt == 4:
                raise
            time.sleep(20 * (attempt + 1))


def main():
    """Télécharge chaque terrain année par année et écrit les fichiers."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("dossier", type=Path)
    parser.add_argument("--debut", type=date.fromisoformat, default=START)
    parser.add_argument("--fin", type=date.fromisoformat, default=datetime.now(timezone.utc).date())
    parser.add_argument("--stations")
    args = parser.parse_args()
    stations = args.stations.split(",") if args.stations else [row["station"] for row in metar.read(metar.OUT / "stations.csv")]
    args.dossier.mkdir(parents=True, exist_ok=True)
    counts = []
    for year in range(args.debut.year, (args.fin - timedelta(days=1)).year + 1):
        start, end = max(args.debut, date(year, 1, 1)), min(args.fin, date(year + 1, 1, 1))
        rows = {}
        for station in stations:
            for row in fetch(station, start, end):
                line = metar.parse(item(station, row["valid"], row["metar"]))
                rows[line["time"], station] = line
            time.sleep(PAUSE)
        received = Counter(station for _, station in rows)
        # part des heures rondes et des demi-heures présentes
        slots = Counter(station for when, station in rows if when[14:16] in ("00", "30"))
        counts += [{"annee": year, "station": s, "messages": received[s], "complet": f"{100 * slots[s] / (48 * (end - start).days):.1f}"} for s in stations]
        with gzip.open(args.dossier / f"metar-{year}.csv.gz", "wt", encoding="utf-8", newline="") as file:
            writer = csv.DictWriter(file, metar.COLUMNS, lineterminator="\n")
            writer.writeheader()
            writer.writerows(row for _, row in sorted(rows.items()))
        print(f"{year} : {len(rows)} messages", flush=True)
    metar.write(args.dossier / "bilan.csv", ["annee", "station", "messages", "complet"], counts)


if __name__ == "__main__":
    main()
