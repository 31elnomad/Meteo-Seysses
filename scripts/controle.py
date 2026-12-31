"""Contrôle des capteurs : la station suit-elle toujours AROME ? Écrit data/controle.json, une fois par jour.

Deux tests par paramètre, sur des journées terminées :
  - rupture : sur 14 jours, la station s'écarte de ce que ses 90 jours précédents laissaient attendre d'après le modèle
    (capteur déplacé, déréglé d'un coup) ;
  - accord : sur 30 jours, la station et le modèle ne varient plus ensemble (capteur bloqué ou qui dérive).
La pluie est jugée sur son cumul de 30 jours, la direction sur sa rotation moyenne.

Une alerte n'est levée que si AROME et ARPEGE la confirment tous les deux : sinon, c'est peut-être le modèle qui se trompe.
Les seuils sont réglés sur les relevés de 2024 à 2026 : aucun déclenchement pour la température, l'humidité et la pression.

Le passé des modèles (jusqu'à fin 2026) est dans data/modeles/historique/ ; la suite vient des prévisions archivées,
dont on garde les trois premières heures.

Usage : python scripts/controle.py [--force]
"""
import json
import sys
from datetime import datetime
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

import forecast as fc

MODELS = ("arome", "arpege")
FOLDER = fc.DATA / "modeles"
OUT = fc.DATA / "controle.json"
RECENT, PAST, MONTH = 14, 90, 30  # jours
SHOWN = 200  # jours rejoués à chaque lancement, pour savoir depuis quand dure une alerte
HOLD = 5  # une alerte reste affichée 5 jours après le dernier déclenchement, pour ne pas clignoter
# colonne : (nom, unité, écart de rupture, corrélation minimale)
SENSORS = {
    "T": ("Température", "°C", 1.2, 0.8), "H": ("Humidité", "%", 6, 0.5), "P": ("Pression", "hPa", 1.3, 0.95),
    "W": ("Vent moyen", "km/h", 2.5, 0.2), "G": ("Rafales", "km/h", 6, 0.35),
    "D": ("Direction du vent", "°", 60, None), "R": ("Pluie", "mm", None, None),
}
NAMES = {"Temperature": "T", "Humidity": "H", "Pressure": "P", "WindStrength": "W", "GustStrength": "G", "Rain": "R", "WindAngle": "D"}
DAY = pd.Timedelta(days=1)


def load_model(name, first):
    """Valeurs horaires d'un modèle depuis `first` : historique, puis trois premières heures de chaque prévision archivée."""
    parts = []
    old = FOLDER / "historique" / f"{name}.csv.gz"
    if old.exists():
        parts.append(pd.read_csv(old, parse_dates=["heure"]).set_index("heure"))
    for path in sorted((FOLDER / name).glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv")):
        if pd.Timestamp(path.stem[:10]) >= first:
            table = pd.read_csv(path)
            parts.append(table[table["echeance"] < 3].assign(heure=lambda t: pd.to_datetime(t["heure"])).set_index("heure")[list(NAMES)])
    table = pd.concat(parts)
    return table[~table.index.duplicated(keep="last")].sort_index().loc[first:].rename(columns=NAMES)


def pair(hourly, model):
    """Station et modèle côte à côte ; `turn` est la rotation de la girouette (nombre complexe), si le vent est suffisant."""
    table = hourly[["T", "H", "P", "W", "G", "R", "U", "V"]].join(model.add_suffix("_m"), how="inner")
    angle = np.degrees(np.arctan2(table["U"], table["V"])) - table["D_m"]
    enough = (table["W_m"] >= 8) & (np.hypot(table["U"], table["V"]) >= fc.MIN_WIND_VECTOR)
    table["turn"] = pd.Series(np.exp(1j * np.radians(angle.to_numpy(dtype=float))), index=table.index).where(enough)
    return table


def correlation(x, y):
    """Corrélation ; 0 pour une mesure bloquée sur une seule valeur."""
    return 0.0 if np.std(x) < 1e-9 or np.std(y) < 1e-9 else float(np.corrcoef(x, y)[0, 1])


def measure(table, key, day):
    """Chiffres d'un paramètre à la fin de `day` contre un modèle ; None s'il manque trop de données."""
    end = day + DAY - pd.Timedelta(hours=1)
    split = day - (RECENT - 1) * DAY
    recent, past = table.loc[split:end], table.loc[split - PAST * DAY:split - pd.Timedelta(hours=1)]
    month = table.loc[day - (MONTH - 1) * DAY:end]
    if key == "R":
        both = month[["R", "R_m"]].dropna()
        return {"station": both["R"].sum(), "modele": both["R_m"].sum()} if len(both) >= 600 else None
    if key == "D":
        now, before = recent["turn"].dropna(), past["turn"].dropna()
        if len(now) < 50 or len(before) < 200:
            return None
        return {"ecart": float(np.degrees(np.angle(now.mean() * np.conj(before.mean()))))}
    now, before, last = (part[[key, f"{key}_m"]].dropna().to_numpy(dtype=float).T for part in (recent, past, month))
    if now.shape[1] < 200 or before.shape[1] < 1000 or last.shape[1] < 400:
        return None
    # ce que la station mesurait d'habitude pour une même valeur du modèle
    slope = np.cov(before[1], before[0])[0, 1] / max(before[1].var(), 1e-9)
    expected = before[0].mean() + slope * (now[1] - before[1].mean())
    return {"ecart": float((now[0] - expected).mean()), "correlation": correlation(last[0], last[1])}


def judge(key, found):
    """Alerte d'une journée (« rupture », « accord » ou None) d'après les chiffres des deux modèles."""
    _, _, step, agreement = SENSORS[key]
    if key == "R":
        station, models = found[0]["station"], [f["modele"] for f in found]
        if min(models) >= 20 and station < 0.25 * min(models) or station >= 20 and station > 3 * max(models):
            return "rupture"
        return None
    gaps = [f["ecart"] for f in found]
    if min(map(abs, gaps)) >= step and len({gap > 0 for gap in gaps}) == 1:
        return "rupture"
    if agreement is not None and max(f["correlation"] for f in found) < agreement:
        return "accord"
    return None


def status(tables, key, days):
    """État d'un paramètre à la fin de la dernière journée, et depuis quand il dure."""
    alerts, latest = {}, None
    for day in days:
        found = [measure(table, key, day) for table in tables]
        if None in found:
            continue
        kind = judge(key, found)
        latest = day, found
        if kind:
            alerts[day] = kind, found
    name, unit, *_ = SENSORS[key]
    result = {"cle": key, "nom": name, "unite": unit, "etat": "inconnu"}
    if latest is None or latest[0] < days[-1] - 3 * DAY:
        return result  # pas assez de mesures récentes
    day, found = latest
    result["etat"] = "ok"
    if alerts and max(alerts) >= day - HOLD * DAY:
        last = first = max(alerts)
        while any(first - back * DAY in alerts for back in range(1, HOLD + 1)):
            first = next(first - back * DAY for back in range(1, HOLD + 1) if first - back * DAY in alerts)
        result["etat"], shown = alerts[last]
        result["depuis"] = f"{first:%Y-%m-%d}"
        found = shown
    result.update({k: round(float(v), 2) for k, v in found[0].items()})  # chiffres contre AROME
    if result["etat"] != "ok":
        result["texte"] = sentence(result)
    return result


def sentence(sensor):
    """Phrase affichée dans le bandeau, pour un capteur en alerte."""
    number = lambda value, digits=1: f"{value:.{digits}f}".replace(".", ",").replace("-", "−")
    day = pd.Timestamp(sensor["depuis"])
    since = f"depuis le {day:%d/%m/%Y}"
    if sensor["cle"] == "R":
        return f"Pluie : {number(sensor['station'], 0)} mm mesurés en 30 jours, contre {number(sensor['modele'], 0)} mm pour AROME ({since})"
    if sensor["etat"] == "accord":
        return f"{sensor['nom']} : ne suit plus AROME {since}"
    if sensor["cle"] == "D":
        return f"Direction du vent : décalée d'environ {number(abs(sensor['ecart']), 0)}° par rapport à AROME {since}"
    more = "de plus" if sensor["ecart"] > 0 else "de moins"
    return f"{sensor['nom']} : {number(abs(sensor['ecart']))} {sensor['unite']} {more} que d'habitude, par rapport à AROME ({since})"


def check(hourly, models, last, shown=SHOWN):
    """État de tous les paramètres à la fin de la journée `last`."""
    tables = [pair(hourly, model) for model in models]
    days = pd.date_range(last - (shown - 1) * DAY, last)
    return [status(tables, key, days) for key in SENSORS]


def main():
    """Contrôle la dernière journée terminée, si ce n'est pas déjà fait."""
    last = pd.Timestamp(datetime.now(ZoneInfo("Europe/Paris")).date()) - DAY
    if OUT.exists() and json.loads(OUT.read_text())["jour"] == f"{last:%Y-%m-%d}" and "--force" not in sys.argv:
        print("Contrôle déjà fait pour cette journée")
        return
    first = last - (SHOWN + PAST + MONTH) * DAY
    sensors = check(fc.load_hourly(), [load_model(name, first) for name in MODELS], last)
    OUT.write_text(json.dumps({"jour": f"{last:%Y-%m-%d}", "capteurs": sensors}, ensure_ascii=False, indent=1) + "\n")
    for sensor in sensors:
        print(sensor)


if __name__ == "__main__":
    main()
