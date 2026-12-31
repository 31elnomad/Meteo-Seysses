"""Bilan de chaque journée terminée : data/journaliers.csv (une ligne par jour depuis 2023).

Les pages Observations et Records s'en servent pour éviter de charger tous les relevés.
Seuls les jours nouveaux, et les sept derniers jours, sont recalculés. Aucune dépendance.

Usage : python scripts/bilans.py [--tout]
"""
import csv
import math
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

DATA = Path(__file__).resolve().parent.parent / "data"
OUT = DATA / "journaliers.csv"
FIELDS = ["date", "releves", "tmin", "tmoy", "tmax", "pluie", "rafale", "rafale_dir",
          "humidite_min", "humidite_max", "pression_min", "pression_max", "rosee_min", "rosee_max", "ressenti_min", "humidex_max", "vent", "pluie_1h"]
# anciens fichiers (2024-2025) : colonnes en français
OLD = {"Temperature": "Température", "Rain": "Pluie 5min", "GustStrength": "Rafales", "GustAngle": "Direction",
       "Humidity": "Humidité", "Pressure": "Pression", "WindStrength": "Vent", "Dew_point": "Point de rosée", "Windchill": "Windchill", "Rain_1h": "Pluie 1h"}


def humidex(temperature, dew_point):
    """Chaleur ressentie avec l'humidité (même formule que la page d'accueil) ; jamais sous la température."""
    vapour = 6.11 * math.exp(5417.753 * (1 / 273.16 - 1 / (273.15 + dew_point)))
    return max(temperature, temperature + 5 / 9 * (vapour - 10))


def summary(path):
    """Bilan d'une journée à partir de son fichier de relevés ; None s'il est vide."""
    with path.open(encoding="utf-8-sig", newline="") as file:
        rows = list(csv.DictReader(file))
    if not rows:
        return None
    names = {key: key if key in rows[0] else OLD[key] for key in OLD}

    def numbers(key):
        """Couples (valeur, ligne) d'une colonne, sans les cases vides."""
        found = []
        for row in rows:
            try:
                value = float(row.get(names[key]) or "")
            except ValueError:
                continue
            if value == value:
                found.append((value, row))
        return found

    temperature, rain, gusts = [v for v, _ in numbers("Temperature")], [v for v, _ in numbers("Rain")], numbers("GustStrength")
    if not temperature:
        return None
    # valeurs la plus basse et la plus haute des autres grandeurs
    low = lambda key: min((v for v, _ in numbers(key)), default="")
    high = lambda key: max((v for v, _ in numbers(key)), default="")
    dew = names["Dew_point"]
    heat = [humidex(v, float(row[dew])) for v, row in numbers("Temperature") if row.get(dew) not in (None, "", "nan")]
    top = max(gusts, key=lambda item: item[0]) if gusts else (None, {})
    return {"date": path.stem, "releves": len(rows), "tmin": min(temperature), "tmoy": round(sum(temperature) / len(temperature), 2),
            "tmax": max(temperature), "pluie": round(sum(rain), 1) if rain else "", "rafale": top[0] if gusts else "",
            "rafale_dir": top[1].get(names["GustAngle"]) or "",
            "humidite_min": low("Humidity"), "humidite_max": high("Humidity"), "pression_min": low("Pressure"), "pression_max": high("Pressure"),
            "rosee_min": low("Dew_point"), "rosee_max": high("Dew_point"), "ressenti_min": low("Windchill"),
            "humidex_max": round(max(heat), 1) if heat else "", "vent": high("WindStrength"), "pluie_1h": high("Rain_1h")}


def main():
    """Complète data/journaliers.csv avec les journées terminées."""
    today = datetime.now(ZoneInfo("Europe/Paris")).date()
    known = {}
    if OUT.exists() and "--tout" not in sys.argv:
        with OUT.open(newline="") as file:
            reader = csv.DictReader(file)
            if reader.fieldnames == FIELDS:  # sinon, une colonne a été ajoutée : on recalcule tout
                known = {row["date"]: row for row in reader}
    recent = (today - timedelta(days=7)).isoformat()
    for path in sorted(DATA.glob("20[0-9][0-9]/[0-9][0-9]/*.csv")):
        try:
            date.fromisoformat(path.stem)
        except ValueError:
            continue
        if path.stem >= today.isoformat() or (path.stem in known and path.stem < recent):
            continue
        result = summary(path)
        if result:
            known[path.stem] = result
    with OUT.open("w", newline="") as file:
        writer = csv.DictWriter(file, FIELDS, lineterminator="\n")
        writer.writeheader()
        writer.writerows(known[day] for day in sorted(known))
    print(f"{len(known)} journées")


if __name__ == "__main__":
    main()
