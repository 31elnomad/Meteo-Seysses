"""Les 25 membres (scénarios) de la V1.3.2, à l'essai.

Même méthode que la V1.3.1 (membres_v131.py), avec les erreurs passées de la V1.3.2. Les 25 pluies sont celles de la V1.3.1 : les deux
versions ont les mêmes risques. Seul change le membre auquel chacune est associée.
Largeur : tirés des erreurs des 60 derniers jours, les scénarios sont trop serrés (75 % des températures dans la fourchette 8 cas sur
10). Ils sont donc écartés de leur moyenne (STRETCH). Facteurs réglés sur janvier à juin 2026, pour que la fourchette contienne 80 % des
observations, et vérifiés sur juillet à décembre. Humidité : pas d'élargissement, car les deux semestres se contredisent. Rafales : inutile.
  sans option       écrit les membres des prévisions des dernières 24 h qui n'en ont pas ;
  --rejeu ARCHIVE   compare les ensembles des cinq versions sur juillet à décembre 2026 (ARCHIVE : dossier des metar-AAAA.csv.gz).
Résultat : data/previsions/v1-3-2/membres/AAAA/MM/*.json (gardés 30 jours), derniers-membres.json et scores-membres.json.
"""
import json
import sys

import numpy as np
import pandas as pd

import forecast as fc
import forecast_v131 as v131
import forecast_v132 as v132
import membres_v117 as base
import membres_v121 as third
import membres_v131 as m131

FOLDER = v132.FOLDER / "membres"
STRETCH = {"Temperature": (1.10, 1.10, 1.15), "Pressure": (1.05, 1.05, 1.05), "WindStrength": (1.10, 1.05, 1.05)}  # par tranche d'échéances
LATEST, RESULT = v132.FOLDER / "derniers-membres.json", v132.FOLDER / "scores-membres.json"


def path_of(issue):
    """Fichier des membres d'un départ."""
    return FOLDER / fc.forecast_path(issue).relative_to(fc.OUT).with_suffix(".json")


def stretch(members, widths=None):
    """Écarte les scénarios de leur moyenne, sans la changer. `widths` : facteurs d'une autre version."""
    for column, factors in (widths or STRETCH).items():
        if column in members:
            values = np.asarray(members[column], dtype=float)
            middle = values.mean(axis=1, keepdims=True)
            members[column] = middle + v132.doses_of(factors, np.arange(len(values)), v132.BANDS)[:, None] * (values - middle)
    if "WindStrength" in members:
        members["WindStrength"] = np.maximum(members["WindStrength"], 0)
        members["GustStrength"] = np.maximum(members["GustStrength"], members["WindStrength"])
    return members


def run(now):
    """Écrit les membres qui manquent, une fois ceux de la V1.3.1 calculés."""
    issues = [issue for issue in fc.departures((now - pd.Timedelta(hours=24)).ceil("h"), now) if v132.path_of(issue).exists() and m131.path_of(issue).exists() and not path_of(issue).exists()]
    if not issues:
        return
    hourly = fc.load_hourly()
    hourly = hourly[hourly.index < now.floor("h")]  # l'heure en cours est incomplète
    clouds = pd.Series(v131.sky(v131.messages(v131.read_files(days=90)), hourly.index)[0], index=hourly.index)
    past = m131.past_data(hourly, clouds, m131.past_forecasts(v132.REPLAY, v132.FOLDER))
    for issue in issues:
        rain = third.sorted_rain(json.loads(m131.path_of(issue).read_text())["scenarios"]["Rain"])
        members = stretch(m131.members_of(pd.read_csv(v132.path_of(issue)), issue, past, rain))
        print(f"{issue:%d/%m %H} h : {'25 membres' if members else 'pas de membres'}")
        if not members:
            continue
        text = json.dumps(m131.content_of(issue, members), separators=(",", ":"))
        path_of(issue).parent.mkdir(parents=True, exist_ok=True)
        path_of(issue).write_text(text)
        LATEST.write_text(text)
    base.drop_old(now, FOLDER)


def replay(hourly, table):
    """Scores des cinq ensembles de juillet à décembre 2026 ; la V1.3.2 y utilise les dosages de janvier à juin."""
    rows = m131.replay(hourly, table)
    rows = rows[pd.to_datetime(rows["emission"]) >= v132.CHECK].reset_index(drop=True)
    clouds = pd.Series(v131.sky(table, hourly.index)[0], index=hourly.index)
    forecasts = v132.checked(hourly)[0]["v132"].reset_index()
    forecasts["heure"] = forecasts["emission"] + pd.to_timedelta(forecasts["echeance"], unit="h")
    past, groups, risks, added = m131.past_data(hourly, clouds, forecasts), dict(tuple(forecasts.groupby("emission"))), v131.rebuild_chances(hourly, table), []
    first, (rains, total) = hourly.index + m131.HOUR, base.rain_past(hourly)
    for text in rows["emission"]:
        issue = pd.Timestamp(text)
        row, members = hourly.index.get_indexer([issue - m131.HOUR])[0], {}
        allowed = base.near(first.hour, issue.hour) & (first <= issue.normalize().replace(day=1) - fc.POINTS * m131.HOUR)
        rain = base.rain_members(risks[issue.month][row], risks[issue.month], rains, total, allowed, first.normalize().to_numpy())
        if issue in groups and rain is not None:
            members = stretch(m131.members_of(groups[issue], issue, past, rain))
        added.append({f"{key}_v132": value for key, value in base.score(members, base.observations(hourly, issue)).items()} if members else {})
    return pd.concat([rows, pd.DataFrame(added)], axis=1).dropna(subset=["crps_Temperature_v132"])


def summary(table):
    """Erreur (CRPS, ou Brier pour les risques) de chaque ensemble, et fourchettes 8 sur 10."""
    names, result = (*m131.NAMES, "v132"), {"departs": len(table), "erreur": {}, "risques": {}}
    for column in base.SCORES:
        result["erreur"][column] = {name: round(float(table[f"crps_{column}_{name}"].mean()), 3) for name in names}
        if f"dans_{column}_v132" in table:
            result["erreur"][column]["dans"] = round(100 * float(table[f"dans_{column}_v132"].mean()))
    for event in ("pluie01", "pluie1", "pluie5"):
        result["risques"][event] = {name: round(float(((table[f"risque_{event}_{name}"] - table[f"vu_{event}"]) ** 2).mean()), 4) for name in names}
    return result


def main():
    """Membres qui manquent, ou rejeu."""
    if len(sys.argv) < 3:
        run(pd.Timestamp.now("Europe/Paris").tz_localize(None))
        return
    hourly = fc.load_hourly()
    found = summary(replay(hourly[hourly.index < "2027-01-01"], v131.messages(v131.read_files(archive=sys.argv[2]))))
    RESULT.write_text(json.dumps(found, separators=(",", ":"), allow_nan=False))
    print(RESULT.read_text())


if __name__ == "__main__":
    main()
