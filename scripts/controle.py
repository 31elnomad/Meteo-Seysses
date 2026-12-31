"""Contrôle des capteurs : la station suit-elle toujours AROME ? Écrit data/controle.json, une fois par jour.

Deux tests par paramètre, sur des journées terminées :
  - rupture : sur 14 jours, la station s'écarte de ce que ses 90 jours précédents laissaient attendre d'après le modèle
    (capteur déplacé, déréglé d'un coup) ;
  - accord : sur 30 jours, la station et le modèle ne varient plus ensemble (capteur bloqué ou qui dérive).
La pluie est jugée sur son cumul de 30 jours, la direction sur sa rotation moyenne.
Quatre contrôles plus fins s'y ajoutent : la température de l'après-midi et celle de la nuit (un abri mal protégé chauffe au
soleil), et le vent faible (un anémomètre déréglé ne descend plus à 0 ou 1 km/h, même par temps calme) et l'humidité par air saturé (un capteur
qui vieillit peut ne plus monter assez haut).

Une alerte n'est levée que si AROME et ARPEGE la confirment tous les deux : sinon, c'est peut-être le modèle qui se trompe.
Les seuils sont réglés sur les relevés de 2024 à 2026 : aucun déclenchement pour la température, l'humidité et la pression.

Le passé des modèles (jusqu'à fin 2026) est dans data/modeles/historique/ ; la suite vient des prévisions archivées,
dont on garde les trois premières heures.

data/controle.json contient l'état des capteurs (« capteurs ») et tous les épisodes d'alerte depuis avril 2024 (« alertes »),
que la page Observations signale sur ses graphiques, l'écart avec les modèles mois par mois (« mois »)
et le vent par direction (« secteurs »).

Usage : python scripts/controle.py [--force : refait la journée] [--tout : rejoue tout le passé]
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
CALM_DAYS = fc.DATA / "calme.csv"
RECENT, PAST, MONTH = 14, 90, 30  # jours
SHOWN = 200  # jours rejoués à chaque lancement ; les alertes plus anciennes sont déjà dans le fichier
START = pd.Timestamp("2024-04-01")  # premier jour jugé : AROME commence fin 2023, et il faut 90 jours de passé
HOLD = 5  # une alerte reste affichée 5 jours après le dernier déclenchement, pour ne pas clignoter
# colonne : (nom, unité, écart de rupture, corrélation minimale)
SENSORS = {
    "T": ("Température", "°C", 1.2, 0.8), "A": ("Temp. après-midi", "°C", 0.95, None), "N": ("Temp. nuit", "°C", 0.8, None), "H": ("Humidité", "%", 6, 0.5), "S": ("Air saturé", "%", None, None), "P": ("Pression", "hPa", 1.3, 0.95),
    "W": ("Vent moyen", "km/h", 2.5, 0.2), "C": ("Vent faible", "%", None, None), "G": ("Rafales", "km/h", 6, 0.35),
    "D": ("Direction du vent", "°", 60, None), "R": ("Pluie", "mm", None, None),
}
NAMES = {"Temperature": "T", "Humidity": "H", "Pressure": "P", "WindStrength": "W", "GustStrength": "G", "Rain": "R", "WindAngle": "D"}
HOURS = {"A": (13, 18), "N": (0, 6)}  # heures de l'après-midi et de la nuit
FLOOR, CALM = 1, 15  # vent faible : moins de 1 % de relevés à 0 ou 1 km/h, alors que les modèles voient au moins 15 h calmes
CEILING, WET, WET_DAYS = 87, 40, 60  # air saturé : moins de 87 % en moyenne sur 60 jours, avec au moins 40 h saturées selon les modèles
DAY = pd.Timedelta(days=1)


def low_wind(first):
    """Pour chaque heure depuis `first` : nombre de relevés de vent, et nombre à 0 ou 1 km/h."""
    parts = []
    for path in sorted(fc.DATA.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv")):
        if path.stem >= f"{first:%Y-%m-%d}":
            table = pd.read_csv(path).rename(columns=fc.LEGACY)
            if {"heure", "WindStrength"} <= set(table.columns):
                parts.append(table[["heure", "WindStrength"]])
    table = pd.concat(parts)
    wind = pd.to_numeric(table["WindStrength"], errors="coerce")
    hour = pd.to_datetime(table["heure"].astype(str).str.slice(0, 19), errors="coerce").dt.floor("h")
    return pd.DataFrame({"seen": wind.notna(), "low": wind <= 1}).groupby(hour).sum()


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
    table = hourly[["T", "H", "P", "W", "G", "R", "U", "V", "seen", "low"]].join(model.add_suffix("_m"), how="inner")
    angle = np.degrees(np.arctan2(table["U"], table["V"])) - table["D_m"]
    enough = (table["W_m"] >= 8) & (np.hypot(table["U"], table["V"]) >= fc.MIN_WIND_VECTOR)
    table["turn"] = pd.Series(np.exp(1j * np.radians(angle.to_numpy(dtype=float))), index=table.index).where(enough)
    return table


def correlation(x, y):
    """Corrélation ; 0 pour une mesure bloquée sur une seule valeur."""
    return 0.0 if np.std(x) < 1e-9 or np.std(y) < 1e-9 else float(np.corrcoef(x, y)[0, 1])


def warmth(table, key):
    """Écart de température avec le modèle, seulement l'après-midi ou la nuit."""
    start, stop = HOURS[key]
    part = table[(table.index.hour >= start) & (table.index.hour < stop)]
    return (part["T"] - part["T_m"]).dropna()


def measure(table, key, day):
    """Chiffres d'un paramètre à la fin de `day` contre un modèle ; None s'il manque trop de données."""
    end = day + DAY - pd.Timedelta(hours=1)
    split = day - (RECENT - 1) * DAY
    recent, past = table.loc[split:end], table.loc[split - PAST * DAY:split - pd.Timedelta(hours=1)]
    month = table.loc[day - (MONTH - 1) * DAY:end]
    if key == "R":
        both = month[["R", "R_m"]].dropna()
        return {"station": both["R"].sum(), "modele": both["R_m"].sum()} if len(both) >= 600 else None
    if key == "C":
        seen = month["seen"].sum()
        return {"part": 100 * month["low"].sum() / seen, "calme": int((month["W_m"] < 5).sum())} if seen >= 5000 else None
    if key == "S":
        wet = table.loc[day - (WET_DAYS - 1) * DAY:end]
        wet = wet.loc[wet["H_m"] >= 95, "H"].dropna()
        return {"moyenne": float(wet.mean()), "heures": len(wet)} if len(wet) >= WET else None
    if key in HOURS:
        now, before = warmth(recent, key), warmth(past, key)
        return {"ecart": float(now.mean() - before.mean())} if len(now) >= 40 and len(before) >= 200 else None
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
    """Alerte d'une journée (« rupture », « accord », « plancher », « plafond » ou None) d'après les chiffres des deux modèles."""
    _, _, step, agreement = SENSORS[key]
    if key == "R":
        station, models = found[0]["station"], [f["modele"] for f in found]
        if min(models) >= 20 and station < 0.25 * min(models) or station >= 20 and station > 3 * max(models):
            return "rupture"
        return None
    if key == "C":
        return "plancher" if found[0]["part"] < FLOOR and min(f["calme"] for f in found) >= CALM else None
    if key == "S":
        return "plafond" if max(f["moyenne"] for f in found) < CEILING else None
    gaps = [f["ecart"] for f in found]
    if min(map(abs, gaps)) >= step and len({gap > 0 for gap in gaps}) == 1:
        return "rupture"
    if agreement is not None and max(f["correlation"] for f in found) < agreement:
        return "accord"
    return None


def scan(tables, key, days):
    """Rejoue un paramètre jour par jour : alertes {jour: (sorte, chiffres)} et derniers chiffres connus (jour, chiffres)."""
    alerts, latest = {}, None
    for day in days:
        found = [measure(table, key, day) for table in tables]
        if None in found:
            continue
        kind = judge(key, found)
        latest = day, found[0]
        if kind:
            alerts[day] = kind, found[0]
    return alerts, latest


def break_day(table, key, first):
    """Jour probable de la rupture : là où la série des écarts bascule le plus nettement, autour du premier signalement."""
    split = first - (RECENT - 1) * DAY
    past, near = table.loc[split - PAST * DAY:split - 7 * DAY], table.loc[split - 21 * DAY:first + DAY - pd.Timedelta(hours=1)]
    if key == "D":
        usual = np.conj(past["turn"].dropna().mean())
        daily = (near["turn"].dropna() * usual).groupby(lambda t: t.normalize()).mean().map(lambda z: float(np.degrees(np.angle(z))))
    elif key in HOURS:
        gap = warmth(near, key) - warmth(past, key).mean()
        daily = gap.groupby(gap.index.normalize()).mean()
    else:
        x, y = past[[f"{key}_m", key]].dropna().to_numpy(dtype=float).T
        slope = np.cov(x, y)[0, 1] / max(x.var(), 1e-9)
        gap = near[key] - y.mean() - slope * (near[f"{key}_m"] - x.mean())
        daily = gap.groupby(gap.index.normalize()).mean().dropna()
    if len(daily) < 10:
        return None
    # somme cumulée des écarts à la moyenne : son extrême marque le changement de niveau
    total = np.abs(np.cumsum(daily.to_numpy() - daily.mean()))[:-1]
    return daily.index[int(np.argmax(total)) + 1]


def group(tables, key, alerts):
    """Alertes regroupées en épisodes : de la même sorte, avec moins de HOLD jours d'interruption."""
    episodes = []
    for kind in ("rupture", "accord", "plancher", "plafond"):
        for day in sorted(day for day, (found, _) in alerts.items() if found == kind):
            if episodes and episodes[-1]["etat"] == kind and day <= episodes[-1]["fin"] + HOLD * DAY:
                episodes[-1]["fin"] = day
            else:
                episodes.append({"cle": key, "etat": kind, "debut": day, "fin": day})
    for episode in episodes:
        if episode["etat"] == "rupture" and key != "R":
            episode["rupture"] = break_day(tables[0], key, episode["debut"])
    return [{k: f"{v:%Y-%m-%d}" if isinstance(v, pd.Timestamp) else v for k, v in e.items() if v is not None} for e in episodes]


def merge(old, new, start):
    """Complète les épisodes déjà connus : ceux d'avant `start`, premier jour rejoué, sont gardés, et prolongés s'ils continuent."""
    start, limit = f"{start:%Y-%m-%d}", f"{start + HOLD * DAY:%Y-%m-%d}"
    kept = [dict(e) for e in old if e["debut"] < start]
    for episode in new:
        same = [e for e in kept if (e["cle"], e["etat"]) == (episode["cle"], episode["etat"]) and e["fin"] >= f"{pd.Timestamp(episode['debut']) - HOLD * DAY:%Y-%m-%d}"]
        if same and episode["debut"] <= limit:
            same[-1]["fin"] = max(same[-1]["fin"], episode["fin"])
        else:
            kept.append(episode)
    return sorted(kept, key=lambda e: (e["debut"], e["cle"]))


def status(key, alerts, latest, episodes, last):
    """État d'un paramètre à la fin de la journée `last`, et depuis quand il dure."""
    name, unit, *_ = SENSORS[key]
    result = {"cle": key, "nom": name, "unite": unit, "minimum": SENSORS[key][3], "etat": "inconnu"}
    if latest is None or latest[0] < last - 3 * DAY:
        return result  # pas assez de mesures récentes
    day, figures = latest
    result["etat"] = "ok"
    if alerts and max(alerts) >= day - HOLD * DAY:
        result["etat"], figures = alerts[max(alerts)]
        episode = [e for e in episodes if e["cle"] == key and e["etat"] == result["etat"]][-1]
        result["depuis"] = episode.get("rupture", episode["debut"])
    result.update({k: round(float(v), 2) for k, v in figures.items()})  # chiffres contre AROME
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
    if sensor["cle"] == "C":
        return f"Vent : ne descend plus à 0 ou 1 km/h, même par temps calme, {since}"
    if sensor["cle"] == "S":
        return f"Humidité : ne monte plus qu'à {number(sensor['moyenne'], 0)} % quand l'air est saturé, {since}"
    if sensor["etat"] == "accord":
        return f"{sensor['nom']} : ne suit plus AROME {since}"
    if sensor["cle"] == "D":
        return f"Direction du vent : décalée d'environ {number(abs(sensor['ecart']), 0)}° par rapport à AROME {since}"
    more = "de plus" if sensor["ecart"] > 0 else "de moins"
    name = {"A": "Température de l'après-midi", "N": "Température de la nuit"}.get(sensor["cle"], sensor["nom"])
    return f"{name} : {number(abs(sensor['ecart']))} {sensor['unite']} {more} que d'habitude, par rapport à AROME ({since})"


def monthly(tables, key):
    """Suivi mois par mois : [mois, écart station − AROME, écart station − ARPEGE, corrélation avec AROME].

    Pluie : différence des cumuls ; vent faible : part des relevés à 0 ou 1 km/h, et air saturé : humidité mesurée, sans écart ; direction : angle moyen entre la girouette et le modèle. Mois de moins de 10 jours ignorés."""
    rows = {}
    for i, table in enumerate(tables):
        for month, part in table.groupby(table.index.to_period("M")):
            if key == "C":
                if i == 0 and part["seen"].sum() >= 3000:  # vent faible : part des relevés à 0 ou 1 km/h
                    rows[str(month)] = [str(month), round(float(100 * part["low"].sum() / part["seen"].sum()), 1), None, None]
                continue
            if key == "S":
                wet = part.loc[part["H_m"] >= 95, "H"].dropna()
                if i == 0 and len(wet) >= 10:  # air saturé : humidité moyenne mesurée à ces heures
                    rows[str(month)] = [str(month), round(float(wet.mean()), 1), None, None]
                continue
            values = part["turn"].dropna() if key == "D" else warmth(part, key) if key in HOURS else part[[key, f"{key}_m"]].dropna()
            if len(values) < (100 if key == "D" else 60 if key in HOURS else 240):
                continue
            row = rows.setdefault(str(month), [str(month), None, None, None])
            if key == "D":
                row[1 + i] = round(float(np.degrees(np.angle(values.mean()))))
                continue
            gap = values if key in HOURS else values[key] - values[f"{key}_m"]
            row[1 + i] = round(float(gap.sum() if key == "R" else gap.mean()), 2)
            if i == 0 and key != "R" and key not in HOURS:
                row[3] = round(correlation(*values.to_numpy(dtype=float).T), 2)
    return [rows[month] for month in sorted(rows) if month >= "2024-01"]  # décembre 2023 est incomplet


def check(hourly, models, last, shown=SHOWN, old=()):
    """État de tous les paramètres à la fin de la journée `last`, et épisodes d'alerte connus."""
    tables = [pair(hourly, model) for model in models]
    days = pd.date_range(last - (shown - 1) * DAY, last)
    scans = {key: scan(tables, key, days) for key in SENSORS}
    episodes = merge(old, [e for key, (alerts, _) in scans.items() for e in group(tables, key, alerts)], days[0])
    return [status(key, alerts, latest, episodes, last) for key, (alerts, latest) in scans.items()], episodes


def follow(hourly, models, last, old):
    """Suivi mensuel de tous les paramètres ; les mois d'avant les données chargées viennent du fichier."""
    tables = [pair(hourly.loc[:last + DAY - pd.Timedelta(hours=1)], model) for model in models]
    whole = str((tables[0].index[0] + 31 * DAY).to_period("M"))  # premier mois sûrement complet dans les données chargées
    result = {}
    for key in SENSORS:
        kept = [row for row in old.get(key, []) if row[0] < whole]
        result[key] = kept + [row for row in monthly(tables, key) if not kept or row[0] >= whole]
    return result


def by_direction(hourly, model, last, old):
    """Vent et rafales par direction, mois par mois : {mois: 8 secteurs (N, NE, … NO) de [heures, vent station, vent AROME, rafales station, rafales AROME]}.

    Ce sont des sommes, que la page additionne sur la période choisie avant de faire les moyennes. La direction est celle
    d'AROME, et les heures où il prévoit moins de 5 km/h sont écartées : la direction n'y a pas de sens."""
    table = hourly[["W", "G"]].join(model[["W", "G", "D"]].add_suffix("_m"), how="inner").loc[:last + DAY - pd.Timedelta(hours=1)].dropna()
    table = table[table["W_m"] >= 5]
    whole = str((model.index[0] + 31 * DAY).to_period("M"))  # premier mois sûrement complet
    result = {month: rows for month, rows in old.items() if month < whole}
    for month, part in table.groupby(table.index.to_period("M")):
        if str(month) >= (whole if result else "2024-01"):
            sector = ((part["D_m"] + 22.5) // 45 % 8).astype(int)
            sums = part.assign(n=1).groupby(sector)[["n", "W", "W_m", "G", "G_m"]].sum().reindex(range(8), fill_value=0)
            result[str(month)] = sums.round().astype(int).to_numpy().tolist()
    return dict(sorted(result.items()))


def save_calm(model, last):
    """data/calme.csv : part des heures calmes de chaque jour (vent sous 5 km/h, en %) selon AROME, pour la page Observations."""
    days = (model["W"] < 5).groupby(model.index.normalize()).agg(["mean", "size"])
    share = (100 * days.loc[days["size"] >= 18, "mean"]).loc[:last].round().astype(int)
    rows = {f"{day:%Y-%m-%d}": str(value) for day, value in share.items()}
    if CALM_DAYS.exists():
        old = dict(line.split(",") for line in CALM_DAYS.read_text().split()[1:])
        rows = {**old, **rows}
    CALM_DAYS.write_text("date,calme\n" + "".join(f"{day},{rows[day]}\n" for day in sorted(rows)))


def main():
    """Contrôle la dernière journée terminée, si ce n'est pas déjà fait."""
    last = pd.Timestamp(datetime.now(ZoneInfo("Europe/Paris")).date()) - DAY
    known = json.loads(OUT.read_text()) if OUT.exists() else {}
    everything = "--tout" in sys.argv or set(known.get("mois", [])) != set(SENSORS) or not CALM_DAYS.exists() or "secteurs" not in known
    if known.get("jour") == f"{last:%Y-%m-%d}" and not everything and "--force" not in sys.argv:
        print("Contrôle déjà fait pour cette journée")
        return
    shown = (last - START).days + 1 if everything else SHOWN
    first = last - (shown + PAST + MONTH) * DAY
    models = [load_model(name, first) for name in MODELS]
    hourly = fc.load_hourly().join(low_wind(first))
    sensors, episodes = check(hourly, models, last, shown, () if everything else known["alertes"])
    months = follow(hourly, models, last, {} if everything else known["mois"])
    sectors = by_direction(hourly, models[0], last, {} if everything else known["secteurs"])
    save_calm(models[0], last)
    # une ligne par capteur, par alerte et par paramètre : fichier court et lisible
    line = lambda items: "[\n" + ",\n".join(json.dumps(item, ensure_ascii=False) for item in items) + "\n]"
    track = ",\n".join(f"{json.dumps(key)}: {json.dumps(rows)}" for key, rows in months.items())
    winds = ",\n".join(f"{json.dumps(month)}: {json.dumps(rows)}" for month, rows in sectors.items())
    OUT.write_text(f'{{"jour": "{last:%Y-%m-%d}",\n"capteurs": {line(sensors)},\n"alertes": {line(episodes)},\n"mois": {{\n{track}\n}},\n"secteurs": {{\n{winds}\n}}}}\n')
    for line in (*sensors, *episodes):
        print(line)


if __name__ == "__main__":
    main()
