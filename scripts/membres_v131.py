"""Les 25 membres (scénarios) de la V1.3.1, à l'essai.

Même méthode que la V1.1.6 (membres_v117.py), avec les erreurs passées de la V1.3.1 : 2026 rejouée, puis les prévisions en direct.
  pluie    le nombre de membres suit les risques de 0,1, 1 et 5 mm sur 24 h, calculés avec les METAR ;
  nuages   erreurs passées de la couverture à Blagnac, comme les autres grandeurs. Là où un membre a de la pluie, son ciel est au
           moins « couvert » : un scénario ne pleut jamais sous un ciel dégagé.
  sans option       écrit les membres des prévisions des dernières 24 h qui n'en ont pas ;
  --rejeu ARCHIVE   compare les ensembles V1.1.1, V1.2.2 et V1.3.1 sur 2026 (ARCHIVE : dossier des metar-AAAA.csv.gz).
Résultat : data/previsions/v1-3-1/membres/AAAA/MM/*.json (gardés 30 jours), derniers-membres.json pour la page, et
data/previsions/v1-3-1/scores-membres.json.
"""
import json
import sys

import numpy as np
import pandas as pd

import essai_v12 as essai
import forecast as fc
import forecast_v131 as v131
import forecast_v16 as v117
import membres_v117 as base
import membres_v121 as third

FOLDER = v131.FOLDER / "membres"
LATEST, RESULT = v131.FOLDER / "derniers-membres.json", v131.FOLDER / "scores-membres.json"
CLOUD = "CloudOctas"
HOUR = pd.Timedelta(hours=1)
FULL = len(fc.SCENARIO_COLUMNS) + 2  # grandeurs d'un ensemble complet : celles des autres versions, pluie et nuages
NAMES = ("v111", "v122", "v131")


def path_of(issue):
    """Fichier des membres d'un départ."""
    return FOLDER / fc.forecast_path(issue).relative_to(fc.OUT).with_suffix(".json")


def past_forecasts():
    """Prévisions V1.3.1 : 2026 rejouée, puis celles faites en direct."""
    frames = [pd.read_csv(v131.REPLAY)] + [pd.read_csv(path) for path in sorted(v131.FOLDER.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))]
    table = pd.concat([frame[["emission", "echeance", *fc.SCORED, CLOUD]] for frame in frames], ignore_index=True)
    table["emission"] = pd.to_datetime(table["emission"])
    table["heure"] = table["emission"] + pd.to_timedelta(table["echeance"], unit="h")
    return table.drop_duplicates(["emission", "echeance"]).sort_values(["emission", "echeance"]).reset_index(drop=True)


def past_data(hourly, clouds):
    """Prévisions terminées : (émissions, erreurs, pluie tombée sur 24 h). `clouds` : couverture observée, par heure."""
    table = past_forecasts()
    emissions, errors = base.past_errors(table, hourly)
    predicted = table.pivot(index="emission", columns="echeance", values=CLOUD).reindex(emissions).to_numpy()
    seen = np.column_stack([clouds.reindex(emissions + lead * HOUR).to_numpy() for lead in range(fc.POINTS)])
    fallen = hourly["R"].rolling(fc.HORIZON, min_periods=fc.HORIZON).sum().reindex(emissions + (fc.HORIZON - 1) * HOUR).to_numpy()
    return emissions, {**errors, CLOUD: seen - predicted}, fallen


def members_of(group, issue, past, rain):
    """Membres d'une prévision : {grandeur : échéances x 25} ; {} s'il manque des erreurs passées ou de la pluie."""
    emissions, errors, fallen = past
    found = base.all_members(group, issue, emissions, errors, rain, fallen)
    if len(found) != FULL - 1:
        return {}
    # les mêmes prévisions passées que dans base.all_members : chaque membre reste cohérent
    used = (emissions <= issue - fc.POINTS * HOUR) & (emissions >= issue - pd.Timedelta(days=fc.MARGIN_DAYS)) & base.near(emissions.hour, issue.hour)
    clouds = fc.scenarios(group[CLOUD].to_numpy(dtype=float)[None, :], errors[CLOUD][used], fc.pick_cases(errors["Temperature"][used]))
    if clouds is None:
        return {}
    wet = np.round(found["Rain"], 1) >= v131.WET
    found[CLOUD] = np.where(wet, np.maximum(np.clip(clouds, 0, 8), v131.SKY["cover"][1]), np.clip(clouds, 0, 8))
    return found


def rain_of(chance, before, hourly, issue):
    """25 pluies passées dont les risques étaient proches de ceux du jour. `before` : risques de chaque heure passée."""
    first = hourly.index + HOUR
    allowed = base.near(first.hour, issue.hour) & (first <= issue - fc.POINTS * HOUR)  # entièrement tombées avant le départ
    return base.rain_members(chance, before, *base.rain_past(hourly), allowed, first.normalize().to_numpy())


def content_of(issue, members):
    """Contenu d'un fichier de membres."""
    values = {column: np.rint(value).astype(int).tolist() if column == CLOUD else fc.compact(column, value) for column, value in members.items()}
    return {"emission": f"{issue:%Y-%m-%d %H:%M}", "scenarios": values}


def run(now):
    """Écrit les membres qui manquent."""
    issues = [issue for issue in fc.departures((now - pd.Timedelta(hours=24)).ceil("h"), now) if v131.path_of(issue).exists() and not path_of(issue).exists()]
    if not issues:
        return
    model, hourly, table = v131.load(v131.MODEL), fc.load_hourly(), v131.recent()
    hourly = hourly[hourly.index < now.floor("h")]  # l'heure en cours est incomplète
    whole = v131.messages(v131.read_files(days=90))  # de quoi vérifier les prévisions des 60 derniers jours
    past = past_data(hourly, pd.Series(v131.sky(whole, hourly.index)[0], index=hourly.index))
    start = pd.Timestamp(str(model["start"]))
    before = pd.DataFrame(model["before"].astype(float), index=pd.date_range(start, periods=len(model["before"]), freq="h")).reindex(hourly.index).to_numpy()
    for issue in issues:
        chance = v131.day_chances(model, hourly, table, issue)
        rain = None if chance is None else rain_of(chance, before, hourly, issue)
        members = {} if rain is None else members_of(pd.read_csv(v131.path_of(issue)), issue, past, rain)
        print(f"{issue:%d/%m %H} h : {'25 membres' if members else 'pas de membres'}")
        if not members:
            continue
        text = json.dumps(content_of(issue, members), separators=(",", ":"))
        path_of(issue).parent.mkdir(parents=True, exist_ok=True)
        path_of(issue).write_text(text)
        LATEST.write_text(text)
    base.drop_old(now, FOLDER)


def replay(hourly, table):
    """Compare les ensembles V1.1.1, V1.2.2 et V1.3.1 sur 2026 : mêmes départs, et pour chacun ses propres erreurs passées."""
    archive, features = essai.archive(hourly), fc.base_features(hourly)
    own = base.own_members(hourly, archive.reset_index(drop=True))
    clouds = pd.Series(v131.sky(table, hourly.index)[0], index=hourly.index)
    past, ours = past_data(hourly, clouds), dict(tuple(past_forecasts().groupby("emission")))
    other, theirs = third.past_data(hourly), dict(tuple(third.past_forecasts().groupby("emission")))
    risks, rows = v131.rebuild_chances(hourly, table), []
    first, (rains, total) = features.index + HOUR, base.rain_past(hourly)
    for month in range(1, 13):
        batch = pd.DatetimeIndex([issue for issue in ours if issue.month == month and issue.year == 2026 and issue in theirs])
        old, old_before = v117.risks_and_past(hourly, features, batch)
        for issue, chance in zip(batch, old):
            allowed = base.near(first.hour, issue.hour) & (first <= batch[0] - fc.POINTS * HOUR)
            same = base.rain_members(chance, old_before, rains, total, allowed, first.normalize().to_numpy())
            row = features.index.get_indexer([issue - HOUR])[0]
            rain = base.rain_members(risks[month][row], risks[month], rains, total, allowed, first.normalize().to_numpy())
            ensembles = [own(issue), base.all_members(theirs[issue], issue, other[0], other[1], same, other[2]), {} if rain is None else members_of(ours[issue], issue, past, rain)]
            if all(len(members) >= FULL - 1 for members in ensembles):
                seen = base.observations(hourly, issue)
                line = {f"{key}_{name}": value for name, members in zip(NAMES, ensembles) for key, value in base.score(members, seen).items()}
                sky = clouds.reindex([issue + lead * HOUR for lead in range(fc.POINTS)]).to_numpy()
                kept = ~np.isnan(sky)
                line["crps_cloud"] = base.crps(ensembles[2][CLOUD][kept], sky[kept]).mean() if kept.any() else np.nan
                low, high = np.percentile(ensembles[2][CLOUD], [10, 90], axis=1)
                line["dans_cloud"] = ((low <= sky) & (sky <= high))[kept].mean() if kept.any() else np.nan
                rows.append({"emission": issue, **line})
        print(f"mois {month}", flush=True)
    return pd.DataFrame(rows)


def summary(table):
    """Erreur (CRPS) de chaque ensemble, gain de la V1.3.1 avec sa marge à 95 % (tirages par semaine), et fourchettes 8 sur 10."""
    week = ((table["emission"] - table["emission"].min()).dt.days // 7).to_numpy()
    draws, result = np.random.default_rng(0).integers(0, week.max() + 1, (2000, week.max() + 1)), {"departs": len(table), "erreur": {}, "risques": {}}
    def gain(one, two):
        sums = [np.bincount(week, np.nan_to_num(values), week.max() + 1) for values in (one, two)]
        spread = np.percentile(100 * (1 - sums[1][draws].sum(axis=1) / sums[0][draws].sum(axis=1)), [2.5, 97.5])
        return [round(float(v), 1) for v in (100 * (1 - sums[1].sum() / sums[0].sum()), *spread)]
    for column in base.SCORES:
        values = {name: table[f"crps_{column}_{name}"].to_numpy(dtype=float) for name in NAMES}
        kept = np.all([~np.isnan(v) for v in values.values()], axis=0)
        values = {name: np.where(kept, v, np.nan) for name, v in values.items()}
        result["erreur"][column] = {**{name: round(float(np.nanmean(v)), 3) for name, v in values.items()}, "gain_v111": gain(values["v111"], values["v131"]), "gain_v122": gain(values["v122"], values["v131"])}
        if f"dans_{column}_v131" in table:
            result["erreur"][column]["dans"] = round(100 * float(table[f"dans_{column}_v131"].mean()))
    for event in ("pluie01", "pluie1", "pluie5"):
        brier = {name: ((table[f"risque_{event}_{name}"] - table[f"vu_{event}_{name}"]) ** 2).to_numpy(dtype=float) for name in NAMES}
        result["risques"][event] = {**{name: round(float(np.nanmean(v)), 4) for name, v in brier.items()}, "gain_v111": gain(brier["v111"], brier["v131"]), "gain_v122": gain(brier["v122"], brier["v131"])}
    result["nuages"] = {"v131": round(float(table["crps_cloud"].mean()), 2), "dans": round(100 * float(table["dans_cloud"].mean()))}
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
