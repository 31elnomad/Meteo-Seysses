"""Les 25 membres (scénarios) de la V1.3.3, 4e chaîne en double.

Même méthode que la V1.3.1 (membres_v131.py), avec les erreurs passées de la V1.3.3. Les 25 pluies sont celles de la V1.3.1 : les deux
versions ont les mêmes risques. Seul change le membre auquel chacune est associée.
Largeur : elle dépend de la situation du jour pour l'humidité, la pression, le vent et les rafales (dispersion.py). Puis, comme pour la V1.3.2, les scénarios sont écartés de leur moyenne (STRETCH). Facteurs réglés sur janvier à juin 2026, pour que la
fourchette « 8 cas sur 10 » contienne 80 % des observations. Humidité : pas d'élargissement, les deux semestres se contredisent.
  sans option       écrit les membres des prévisions des dernières 24 h qui n'en ont pas ;
  --rejeu ARCHIVE   compare les ensembles des six versions sur juillet à décembre 2026 (ARCHIVE : dossier des metar-AAAA.csv.gz).
Résultat : data/previsions/v1-3-3/membres/AAAA/MM/*.json (gardés 30 jours), derniers-membres.json et scores-membres.json.
Janvier 2027 : scores-membres.csv (un départ par ligne) et data/previsions/membres-v133.json, lu par pages/membres.js.
"""
import json
import sys

import numpy as np
import pandas as pd

import dispersion
import forecast as fc
import forecast_v121 as v121
import forecast_v131 as v131
import forecast_v133 as v133
import membres_v117 as base
import membres_v121 as third
import membres_v131 as m131
import membres_v132 as m132

FOLDER = v133.FOLDER / "membres"
STRETCH = {"Temperature": (1.15, 1.10, 1.10), "Pressure": (1.05, 1.0, 1.0), "WindStrength": (1.10, 1.05, 1.05)}  # par tranche d'échéances
LATEST, RESULT = v133.FOLDER / "derniers-membres.json", v133.FOLDER / "scores-membres.json"


TABLE, DUEL_FILE = v133.FOLDER / "scores-membres.csv", fc.OUT / "membres-v133.json"
DUELS = {"v133_v11": "v11", "v133_v116": "v116", "v133_v121": "v121", "v133_v131": "v131"}  # chaque version face à laquelle la V1.3.3 est jugée


def path_of(issue):
    """Fichier des membres d'un départ."""
    return FOLDER / fc.forecast_path(issue).relative_to(fc.OUT).with_suffix(".json")


def update_duels(part, table, days):
    """Remplace une partie des duels (« rejeu » ou « direct »)."""
    content = json.loads(DUEL_FILE.read_text()) if DUEL_FILE.exists() else {"rejeu": None, "direct": None}
    DUEL_FILE.write_text(json.dumps({**content, part: m131.duels(table, days, "v133", DUELS)}, separators=(",", ":"), allow_nan=False))


def update_scores(hourly):
    """Note les prévisions de janvier terminées, sur les départs que les cinq ensembles ont en commun."""
    table = pd.read_csv(TABLE) if TABLE.exists() else pd.DataFrame(columns=["emission"])
    known, rows = set(table["emission"]), []
    for issue in fc.departures(v121.START, v121.END):
        if f"{issue:%Y-%m-%d %H:%M}" in known or issue + fc.HORIZON * m131.HOUR > hourly.index[-1]:
            continue
        ensembles = [third.scenarios_of(path) for path in (fc.OUT / "marges" / fc.forecast_path(issue).relative_to(fc.OUT).with_suffix(".json"), base.path_of(issue), third.path_of(issue))]
        ensembles += [json.loads(path.read_text())["scenarios"] if path.exists() else None for path in (m131.path_of(issue), path_of(issue))]
        if all(ensembles):
            rows.append(m131.score_row(issue, ensembles, base.observations(hourly, issue), (*m131.NAMES, "v133")))
    if rows:
        table = pd.concat([table, pd.DataFrame(rows)], ignore_index=True) if len(table) else pd.DataFrame(rows)
        table.sort_values("emission").round(4).to_csv(TABLE, index=False)
        update_duels("direct", table, 3)


def run(now, since=None):
    """Écrit les membres qui manquent, des dernières 24 h ou depuis une date, une fois ceux de la V1.3.1 calculés."""
    issues = [issue for issue in fc.departures(since or (now - pd.Timedelta(hours=24)).ceil("h"), now) if v133.path_of(issue).exists() and m131.path_of(issue).exists() and not path_of(issue).exists()]
    if not issues:
        return
    hourly = fc.load_hourly()
    hourly = hourly[hourly.index < now.floor("h")]  # l'heure en cours est incomplète
    clouds = pd.Series(v131.sky(v131.messages(v131.read_files(days=90)), hourly.index)[0], index=hourly.index)
    table = m131.past_forecasts(v133.REPLAY, v133.FOLDER)
    sizes = dispersion.Sizes(table, hourly, m131.past_data(hourly, clouds, table))
    for issue in issues:
        rain = third.sorted_rain(json.loads(m131.path_of(issue).read_text())["scenarios"]["Rain"])
        members = m132.stretch(m131.members_of(pd.read_csv(v133.path_of(issue)), issue, sizes.scaled(issue), rain), STRETCH)
        print(f"{issue:%d/%m %H} h : {'25 membres' if members else 'pas de membres'}")
        if not members:
            continue
        text = json.dumps(m131.content_of(issue, members) | {"largeur": sizes.width(issue)}, separators=(",", ":"))
        path_of(issue).parent.mkdir(parents=True, exist_ok=True)
        path_of(issue).write_text(text)
        LATEST.write_text(text)
    base.drop_old(now, FOLDER)


def replay(hourly, table):
    """Scores des six ensembles de juillet à décembre 2026, sur les mêmes départs."""
    rows = m132.replay(hourly, table).reset_index(drop=True)
    clouds = pd.Series(v131.sky(table, hourly.index)[0], index=hourly.index)
    forecasts = pd.read_csv(v133.REPLAY, parse_dates=["emission"])
    forecasts["heure"] = forecasts["emission"] + pd.to_timedelta(forecasts["echeance"], unit="h")
    sizes, groups, risks, added = dispersion.Sizes(forecasts, hourly, m131.past_data(hourly, clouds, forecasts)), dict(tuple(forecasts.groupby("emission"))), v131.rebuild_chances(hourly, table), []
    first, (rains, total) = hourly.index + m131.HOUR, base.rain_past(hourly)
    for text in rows["emission"]:
        issue = pd.Timestamp(text)
        row, members = hourly.index.get_indexer([issue - m131.HOUR])[0], {}
        allowed = base.near(first.hour, issue.hour) & (first <= issue.normalize().replace(day=1) - fc.POINTS * m131.HOUR)
        rain = base.rain_members(risks[issue.month][row], risks[issue.month], rains, total, allowed, first.normalize().to_numpy())
        if issue in groups and rain is not None:
            members = m132.stretch(m131.members_of(groups[issue], issue, sizes.scaled(issue), rain), STRETCH)
        added.append({f"{key}_v133": value for key, value in base.score(members, base.observations(hourly, issue)).items()} if members else {})
    return pd.concat([rows, pd.DataFrame(added)], axis=1).dropna(subset=["crps_Temperature_v133"])


def summary(table):
    """Erreur (CRPS, ou Brier pour les risques) de chaque ensemble, et fourchettes 8 sur 10."""
    names, result = (*m131.NAMES, "v132", "v133"), {"departs": len(table), "erreur": {}, "risques": {}}
    for column in base.SCORES:
        result["erreur"][column] = {name: round(float(table[f"crps_{column}_{name}"].mean()), 3) for name in names}
        if f"dans_{column}_v133" in table:
            result["erreur"][column]["dans"] = round(100 * float(table[f"dans_{column}_v133"].mean()))
    for event in ("pluie01", "pluie1", "pluie5"):
        result["risques"][event] = {name: round(float(((table[f"risque_{event}_{name}"] - table[f"vu_{event}"]) ** 2).mean()), 4) for name in names}
    return result


def main():
    """Membres qui manquent, ou rejeu."""
    hourly = fc.load_hourly()
    if "--rejeu" not in sys.argv:
        now = pd.Timestamp.now("Europe/Paris").tz_localize(None)
        run(now, v133.option("--depuis"))
        update_scores(hourly[hourly.index < now.floor("h")])
        return
    table = replay(hourly[hourly.index < "2027-01-01"], v131.messages(v131.read_files(archive=sys.argv[2])))
    update_duels("rejeu", table, 7)
    found = summary(table)
    RESULT.write_text(json.dumps(found, separators=(",", ":"), allow_nan=False))
    print(RESULT.read_text())


if __name__ == "__main__":
    main()
