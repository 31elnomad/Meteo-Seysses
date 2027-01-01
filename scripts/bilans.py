"""Bilan de chaque journée terminée : data/journaliers.csv (une ligne par jour depuis 2023).

Les pages Observations et Records s'en servent pour éviter de charger tous les relevés.
Seuls les jours nouveaux, et les sept derniers jours, sont recalculés. Aucune dépendance.

data/resumes.csv : moyennes de chaque journée terminée, pour l'ancienne prévision du lendemain.
data/jour.csv : bilan provisoire de la journée en cours, pour la page Records.
data/records.json : records battus depuis deux mois, journée en cours comprise, pour le bandeau et la page Records.

Usage : python scripts/bilans.py [--tout]
"""
import calendar
import csv
import json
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


RECORDS = DATA / "records.json"
DAILY = DATA / "resumes.csv"  # résumés pour l'ancienne prévision du lendemain (pages/prevision.js)
CURRENT = DATA / "jour.csv"  # bilan provisoire de la journée en cours, mêmes colonnes
KEPT = 60  # jours de records battus gardés dans le fichier
FULL_DAY = 250  # relevés pour qu'une journée soit jugée complète (même règle que pages/records.js)
ENOUGH = 45  # jours déjà connus du même mois, pour parler d'un record mensuel
# (nom, colonne, sens, unité, journée complète exigée) ; mêmes records que dans pages/records.js
KINDS = [
    ("Température la plus haute", "tmax", 1, "°C", False), ("Température la plus basse", "tmin", -1, "°C", False),
    ("Minimale la plus haute", "tmin", 1, "°C", True), ("Maximale la plus basse", "tmax", -1, "°C", True),
    ("Journée la plus chaude", "tmoy", 1, "°C", True), ("Journée la plus froide", "tmoy", -1, "°C", True),
    ("Humidex", "humidex_max", 1, "", False), ("Windchill", "ressenti_min", -1, "°C", False),
    ("Point de rosée le plus haut", "rosee_max", 1, "°C", False), ("Point de rosée le plus bas", "rosee_min", -1, "°C", False),
    ("Humidité la plus haute", "humidite_max", 1, "%", False), ("Humidité la plus basse", "humidite_min", -1, "%", False),
    ("Pression la plus haute", "pression_max", 1, "hPa", False), ("Pression la plus basse", "pression_min", -1, "hPa", False),
    ("Rafale", "rafale", 1, "km/h", False), ("Vent moyen sur 5 min", "vent", 1, "km/h", False),
    ("Pluie en 1 heure", "pluie_1h", 1, "mm", False), ("Pluie en un jour", "pluie", 1, "mm", False),
]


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


DAILY_FIELDS = ["date", "n", "lastHour", "tmin", "tmax", "tmean", "pmean", "pdelta", "hmean", "windE", "windN", "gust", "rain"]
DIRECTIONS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"]
OLD_DAILY = {"heure": "Date", "Temperature": "Température", "Humidity": "Humidité", "WindAngle": "Direction", "WindStrength": "Vent",
             "GustStrength": "Rafales", "Pressure": "Pression", "Rain": "Pluie 5min"}


def daily(path):
    """Moyennes d'une journée pour prévoir le lendemain ; None avec moins de 100 relevés, sans température ou sans pression."""
    with path.open(encoding="utf-8-sig", newline="") as file:
        rows = list(csv.DictReader(file))
    if len(rows) < 100:
        return None

    def cell(row, key):
        """Texte d'une case, avec l'ancien nom de la colonne si besoin."""
        return (row.get(key) or row.get(OLD_DAILY[key]) or "").strip()

    def number(row, key):
        """Nombre d'une case, ou None."""
        try:
            value = float(cell(row, key))
        except ValueError:
            return None
        return value if math.isfinite(value) else None

    column = lambda key: [value for value in (number(row, key) for row in rows) if value is not None]
    mean = lambda values: sum(values) / len(values) if values else 0
    temperature, pressure = column("Temperature"), column("Pressure")
    if not temperature or not pressure:
        return None
    wind = [(number(row, "WindStrength"), DIRECTIONS.index(cell(row, "WindAngle")) * math.pi / 8) for row in rows
            if cell(row, "WindAngle") in DIRECTIONS and number(row, "WindStrength") is not None]
    values = {"tmin": min(temperature), "tmax": max(temperature), "tmean": mean(temperature), "pmean": mean(pressure), "pdelta": pressure[-1] - pressure[0],
              "hmean": mean(column("Humidity")), "windE": mean([speed * math.sin(angle) for speed, angle in wind]), "windN": mean([speed * math.cos(angle) for speed, angle in wind]),
              "gust": max([0, *column("GustStrength")]), "rain": sum(column("Rain"))}
    return {"date": path.stem, "n": len(rows), "lastHour": int(cell(rows[-1], "heure")[11:13]), **{key: round(value, 4) for key, value in values.items()}}


def beaten(days, today):
    """Records battus, jour après jour : comparés à tout ce qui précède. `days` : bilans par ordre de date.

    Portée « absolu » (toute la période) ou « mois » (meilleur mois de janvier, par exemple). Une égalité ne compte pas.
    La journée en cours est jugée pour les valeurs extrêmes, pas pour ce qui demande une journée complète."""
    found, best, counts, sums = [], {}, {}, {}

    def compare(name, unit, sense, value, when, scopes, whole):
        """Compare une valeur aux meilleures connues ; note le record de plus grande portée, puis retient la valeur."""
        broken = [(scope, best[key]) for scope, key, ready in scopes if ready and key in best and (value - best[key][0]) * sense > 1e-9]
        if broken:
            scope, (old, date_old) = broken[0]
            found.append({"date": when, "nom": name, "valeur": round(value, 1), "unite": unit, "portee": scope, "ancien": round(old, 1), "ancien_date": date_old,
                          "complet": whole})  # connu seulement une fois la journée finie
        for _, key, _ in scopes:
            if key not in best or (value - best[key][0]) * sense > 1e-9:
                best[key] = value, when

    for day in days:
        when, month, over = day["date"], day["date"][5:7], day["date"] < today
        full = over and int(day["releves"]) >= FULL_DAY
        for name, column, sense, unit, whole in KINDS:
            if day[column] in ("", None) or whole and not full:
                continue
            compare(name, unit, sense, float(day[column]), when,
                    [("absolu", (name,), counts.get((name,), 0) >= 365), ("mois", (name, month), counts.get((name, month), 0) >= ENOUGH)], whole)
            for key in ((name,), (name, month)):
                counts[key] = counts.get(key, 0) + 1
        # cumul du mois : le plus fort dès qu'il est dépassé, le plus faible une fois le mois fini
        if day["pluie"] in ("", None):
            continue
        total = sums.setdefault(when[:7], [0.0, 0, False])
        total[0] += float(day["pluie"])
        total[1] += 1
        high, low = best.get(("cumul fort", month)), best.get(("cumul faible", month))
        if high and total[0] > high[0] + 1e-9 and not total[2] and counts.get(("cumul", month), 0) >= 2:
            total[2] = True
            found.append({"date": when, "nom": "Cumul de pluie du mois", "valeur": round(total[0], 1), "unite": "mm", "portee": "mois", "ancien": round(high[0], 1), "ancien_date": high[1], "complet": False})
        length = calendar.monthrange(int(when[:4]), int(month))[1]
        if over and int(when[8:]) == length and total[1] >= length - 1:
            if low and total[0] < low[0] - 1e-9 and counts.get(("cumul", month), 0) >= 2:
                found.append({"date": when, "nom": "Mois le plus sec", "valeur": round(total[0], 1), "unite": "mm", "portee": "mois", "ancien": round(low[0], 1), "ancien_date": low[1], "complet": True})
            if not high or total[0] > high[0]:
                best[("cumul fort", month)] = total[0], when[:7]
            if not low or total[0] < low[0]:
                best[("cumul faible", month)] = total[0], when[:7]
            counts[("cumul", month)] = counts.get(("cumul", month), 0) + 1
    return found


def read(path, fields):
    """Lignes déjà calculées, par date ; rien si le fichier manque ou si ses colonnes ont changé : tout est alors recalculé."""
    if not path.exists() or "--tout" in sys.argv:
        return {}
    with path.open(newline="") as file:
        reader = csv.DictReader(file)
        return {row["date"]: row for row in reader} if reader.fieldnames == fields else {}


def write(path, rows, fields=FIELDS):
    """Écrit des bilans dans un fichier CSV."""
    with path.open("w", newline="") as file:
        writer = csv.DictWriter(file, fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def main():
    """Complète data/journaliers.csv avec les journées terminées."""
    today = datetime.now(ZoneInfo("Europe/Paris")).date()
    known, means = read(OUT, FIELDS), read(DAILY, DAILY_FIELDS)
    recent = (today - timedelta(days=7)).isoformat()
    for path in sorted(DATA.glob("20[0-9][0-9]/[0-9][0-9]/*.csv")):
        try:
            date.fromisoformat(path.stem)
        except ValueError:
            continue
        if path.stem >= today.isoformat():
            continue
        for table, calculate in ((known, summary), (means, daily)):
            if path.stem not in table or path.stem >= recent:
                result = calculate(path)
                if result:
                    table[path.stem] = result
    write(OUT, [known[day] for day in sorted(known)])
    write(DAILY, [means[day] for day in sorted(means)], DAILY_FIELDS)
    print(f"{len(known)} journées")
    # records battus : bilans terminés, plus la journée en cours si elle a commencé
    path = DATA / f"{today:%Y}" / f"{today:%m}" / f"{today:%Y-%m-%d}.csv"
    current = summary(path) if path.exists() else None
    if current:
        write(CURRENT, [current])
    found = beaten([known[day] for day in sorted(known)] + ([current] if current else []), today.isoformat())
    first = (today - timedelta(days=KEPT)).isoformat()
    lines = ",\n".join(json.dumps(record, ensure_ascii=False) for record in found if record["date"] >= first)
    RECORDS.write_text(f"[\n{lines}\n]\n", encoding="utf-8")


if __name__ == "__main__":
    main()
