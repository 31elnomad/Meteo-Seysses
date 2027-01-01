"""Les 25 membres (scénarios) de la V1.2.2, 2e chaîne en double jusqu'au 31/01/2027 à 21 h.

Même méthode que la V1.1.6 (membres_v117.py), avec les erreurs passées de la V1.2.2 : 2026 rejouée, puis les prévisions faites en direct.
Pluie : la V1.2.2 a les mêmes risques sur 24 h que la V1.1.6, donc les 25 mêmes pluies ; seul change le membre auquel chacune est associée.
  sans option   écrit les membres qui manquent (même format que ceux de la V1.1.6), puis note les prévisions terminées ;
  --rejeu       compare aussi les trois ensembles (V1.1.1, V1.1.6 et V1.2.2) sur 2026. Quelques minutes.
Résultat : data/previsions/v1-2-1/membres/AAAA/MM/*.json, et data/previsions/membres-v121.json pour les pages Essais et Double.
"""
import argparse
import json

import numpy as np
import pandas as pd

import essai_v12 as essai
import essai_v121
import forecast as fc
import forecast_v121 as v121
import forecast_v16 as v117
import membres_v117 as base

FOLDER = v121.FOLDER / "membres"
TABLE = v121.FOLDER / "scores-membres.csv"  # scores des trois ensembles, une ligne par émission terminée
RESULT = fc.OUT / "membres-v121.json"
NAMES = ("v11", "v116", "v121")
DUELS = {"v121_v11": ("v11", "v121"), "v121_v116": ("v116", "v121")}  # référence, puis nouvelle version
FULL = len(fc.SCENARIO_COLUMNS) + 1  # nombre de grandeurs d'un ensemble complet


def path_of(issue):
    """Fichier des membres d'une émission."""
    return FOLDER / fc.forecast_path(issue).relative_to(fc.OUT).with_suffix(".json")


def past_forecasts():
    """Prévisions V1.2.2 : 2026 rejouée, puis celles faites en direct."""
    frames = [pd.read_csv(essai_v121.REPLAY)] + [pd.read_csv(path) for path in sorted(v121.FOLDER.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))]
    table = pd.concat([frame[["emission", "echeance", *fc.SCORED]] for frame in frames], ignore_index=True)
    table["emission"] = pd.to_datetime(table["emission"])
    table["heure"] = table["emission"] + pd.to_timedelta(table["echeance"], unit="h")
    return table.sort_values(["emission", "echeance"]).reset_index(drop=True)


def past_data(hourly):
    """Prévisions V1.2.2 terminées : (émissions, erreurs, pluie tombée sur les 24 h de chacune)."""
    emissions, errors = base.past_errors(past_forecasts(), hourly)
    fallen = hourly["R"].rolling(fc.HORIZON, min_periods=fc.HORIZON).sum().reindex(emissions + (fc.HORIZON - 1) * essai.HOUR).to_numpy()
    return emissions, errors, fallen


def sorted_rain(members):
    """Les 25 pluies de la V1.1.6, du total le plus faible au plus fort."""
    members = np.asarray(members, dtype=float)
    return members[:, np.argsort(members[:fc.HORIZON].sum(axis=0), kind="stable")]


def scenarios_of(path):
    """Membres enregistrés dans un fichier ; None s'ils manquent ou ne sont pas complets."""
    found = json.loads(path.read_text()).get("scenarios") if path.exists() else None
    return found if found and len(found) == FULL else None


def write_members(hourly):
    """Écrit les membres qui manquent, une fois ceux de la V1.1.6 calculés."""
    past = None
    for issue in pd.date_range(v121.START, v121.END, freq="3h"):
        if path_of(issue).exists() or not v121.path_of(issue).exists():
            continue
        other = scenarios_of(base.path_of(issue))
        if other is None:
            continue
        past = past or past_data(hourly)
        members = base.all_members(pd.read_csv(v121.path_of(issue)), issue, *past[:2], sorted_rain(other["Rain"]), past[2])
        if len(members) != FULL:
            continue
        content = {"emission": issue.strftime("%Y-%m-%d %H:%M"), "scenarios": {column: fc.compact(column, values) for column, values in members.items()}}
        path_of(issue).parent.mkdir(parents=True, exist_ok=True)
        path_of(issue).write_text(json.dumps(content, separators=(",", ":")))
        print(f"Membres V1.2.2 écrits : {path_of(issue).relative_to(fc.ROOT)}")


def score_row(issue, ensembles, seen):
    """Une ligne du tableau des scores : les trois ensembles côte à côte."""
    row = {"emission": issue.strftime("%Y-%m-%d %H:%M")}
    for name, members in zip(NAMES, ensembles):
        for key, value in base.score(members, seen).items():
            row[key if key.startswith("vu_") else f"{key}_{name}"] = value
    return row


def duels(table, days):
    """Résumé des duels, au format de membres_v117.summary : « v11 » y est la référence, « v117 » la nouvelle version."""
    result = {}
    for duel, names in DUELS.items():
        columns = {f"{key[:-len(name) - 1]}_{place}": table[key] for name, place in zip(names, base.VERSIONS) for key in table.columns if key.endswith(f"_{name}")}
        result[duel] = base.summary(pd.DataFrame({**{key: table[key] for key in table.columns if key == "emission" or key.startswith("vu_")}, **columns}), days)
    return result


def update_scores(hourly):
    """Ajoute les émissions terminées au tableau des scores."""
    table = pd.read_csv(TABLE) if TABLE.exists() else pd.DataFrame(columns=["emission"])
    known, rows = set(table["emission"]), []
    for issue in pd.date_range(v121.START, v121.END, freq="3h"):
        if issue.strftime("%Y-%m-%d %H:%M") in known or issue + fc.HORIZON * essai.HOUR > hourly.index[-1]:
            continue
        place = fc.forecast_path(issue).relative_to(fc.OUT).with_suffix(".json")
        ensembles = [scenarios_of(path) for path in (fc.OUT / "marges" / place, base.path_of(issue), path_of(issue))]
        if all(ensembles):
            rows.append(score_row(issue, ensembles, base.observations(hourly, issue)))
    if rows:
        table = pd.concat([table, pd.DataFrame(rows)], ignore_index=True) if len(table) else pd.DataFrame(rows)
        table.sort_values("emission").round(4).to_csv(TABLE, index=False)
    return table


def replay(hourly):
    """Compare les trois ensembles sur 2026 : mêmes émissions, et pour chacun ses propres erreurs passées."""
    hourly = hourly[hourly.index < v121.START]
    archive, features = essai.archive(hourly), fc.base_features(hourly)
    issues, own = pd.DatetimeIndex(sorted(archive["emission"].unique())), base.own_members(hourly, archive.reset_index(drop=True))
    chains = [(dict(tuple(forecasts().groupby("emission"))), data(hourly)) for forecasts, data in ((base.past_forecasts, base.past_data), (past_forecasts, past_data))]
    first, (table, total), rows = features.index + essai.HOUR, base.rain_past(hourly), []
    for month in range(1, 13):  # régressions du risque réapprises chaque mois, sur le passé seulement
        batch = issues[issues.month == month]
        chances, before = v117.risks_and_past(hourly, features, batch)
        start = features.index.get_indexer(batch[:1] - essai.HOUR)[0]
        for issue, chance in zip(batch, chances):
            if not all(issue in groups for groups, _ in chains):
                continue
            allowed = base.near(first.hour, issue.hour) & (np.arange(len(first)) < start - fc.POINTS)
            rain = base.rain_members(chance, before, table, total, allowed, first.normalize().to_numpy())
            ensembles = [own(issue)] + [base.all_members(groups[issue], issue, past[0], past[1], rain, past[2]) for groups, past in chains]
            if all(len(members) == FULL for members in ensembles):
                rows.append(score_row(issue, ensembles, base.observations(hourly, issue)))
    return duels(pd.DataFrame(rows), 7)


def main():
    """Calcule les membres qui manquent, puis met à jour les comparaisons."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--rejeu", action="store_true", help="compare aussi les trois ensembles sur 2026")
    args = parser.parse_args()
    now, hourly = v121.v116.now_paris(), fc.load_hourly()
    hourly = hourly[hourly.index < now.floor("h")]  # l'heure en cours est incomplète
    previous = json.loads(RESULT.read_text()) if RESULT.exists() else {}
    played = replay(hourly) if args.rejeu else previous.get("rejeu")
    write_members(hourly)
    table = update_scores(hourly)
    base.drop_old(now, FOLDER)  # scénarios gardés 30 jours
    content = {"fait": now.strftime("%Y-%m-%d %H:%M"), "rejeu": played, "direct": duels(table, 3) if len(table) else None}
    RESULT.write_text(json.dumps(content, separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    main()
