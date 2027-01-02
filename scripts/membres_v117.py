"""Les 25 membres (scénarios) de la V1.1.6 (appelée V1.1.7 jusqu'au 01/01/2027).

Pour tout sauf la pluie, même méthode que la V1.1.1 (forecast.py, scenarios), avec les erreurs de la V1.1.6 : à chaque échéance,
25 quantiles des erreurs des 60 derniers jours, rangés dans l'ordre de 25 vraies prévisions passées.
Pour la pluie, le nombre de membres suit le risque annoncé : avec 40 % de risque d'avoir 1 mm ou plus, 10 membres sur 25 ont 1 mm
ou plus. Chaque membre est la pluie réellement tombée après une heure passée où les risques étaient proches de ceux du jour.
"""
import argparse
import json

import numpy as np
import pandas as pd

import essai_v12 as essai
import forecast as fc
import forecast_v15 as v116
import forecast_v16 as v117

REPLAY = fc.OUT / "v1-5" / "rejeu-2026.csv.gz"  # V1.1.6 rejouée sur 2026 : donne les erreurs passées jusqu'en mars 2027
FOLDER = fc.OUT / "v1-6" / "membres"
TABLE = fc.OUT / "v1-6" / "scores-membres.csv"  # scores des deux ensembles, une ligne par émission terminée
RESULT = fc.OUT / "membres-v117.json"
LIMITS = v117.LIMITS
MARGIN = 1e-6
VERSIONS = ("v11", "v117")
# Événements vérifiés : (membres, observé) -> tableau de vrais et de faux
TOTALS = {"pluie01": 0.1, "pluie1": 1, "pluie5": 5, "pluie10": 10}
EVENTS = [*TOTALS, "chaud30", "chaud35", "gel"]
# Colonnes des relevés horaires
LETTERS = {"Temperature": "T", "Humidity": "H", "Pressure": "P", "WindStrength": "W", "GustStrength": "G", "Rain": "R"}
SCORES = [*fc.SCENARIO_COLUMNS, "Rain", "RainTotal"]


def path_of(issue):
    """Fichier des membres d'une émission."""
    return FOLDER / fc.forecast_path(issue).relative_to(fc.OUT).with_suffix(".json")


def past_forecasts(until=None):
    """Prévisions V1.1.6 : 2026 rejouée, puis celles calculées en vrai."""
    frames = [pd.read_csv(REPLAY)] + [pd.read_csv(path) for path in sorted((fc.OUT / "v1-5").glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))]
    table = pd.concat(frames, ignore_index=True)
    table["emission"] = pd.to_datetime(table["emission"])
    table["heure"] = table["emission"] + pd.to_timedelta(table["echeance"], unit="h")
    return table.sort_values(["emission", "echeance"]).reset_index(drop=True)


def past_errors(table, hourly):
    """Erreurs (observé − prévu) des prévisions terminées : émissions, et {grandeur : prévisions x échéances}."""
    done = fc.complete_forecasts(table, hourly).sort_values(["emission", "echeance"]).reset_index(drop=True)
    errors = {}
    for column in fc.SCENARIO_COLUMNS:
        predicted, observed, _ = fc.series(done, hourly, column)
        gap = observed - predicted
        errors[column] = np.asarray(fc.wrap(gap) if column == fc.WIND_ANGLE else gap, dtype=float).reshape(-1, fc.POINTS)
    return pd.DatetimeIndex(done["emission"].to_numpy()[::fc.POINTS]), errors


def near(hours, hour):
    """Heures de départ proches (fc.NEAR_HOURS)."""
    return np.abs((np.asarray(hours) - hour + 12) % 24 - 12) <= fc.NEAR_HOURS


def rain_past(hourly):
    """Pluie des 25 heures qui suivent chaque heure : tableau heures x échéances, et total sur 24 h."""
    rain = hourly["R"].to_numpy(dtype=float)
    padded = np.concatenate([rain, np.full(fc.POINTS, np.nan)])
    table = np.lib.stride_tricks.sliding_window_view(padded, fc.POINTS)[1:len(rain) + 1]
    return table, table[:, :fc.HORIZON].sum(axis=1)


def rain_members(chance, before, table, total, allowed, days):
    """25 pluies passées (échéances x membres, du total le plus faible au plus fort).

    chance : risques du jour ; before : risques des heures passées ; allowed : heures passées utilisables ; days : leur jour."""
    def logit(values):
        values = np.clip(values, 0.002, 0.998)
        return np.log(values / (1 - values))
    usable = allowed & ~np.isnan(before).any(axis=1) & ~np.isnan(table).any(axis=1)
    distance = ((logit(before) - logit(chance)) ** 2).sum(axis=1)
    counts = np.rint(fc.SCENARIOS * np.asarray(chance)).astype(int)
    wanted = [fc.SCENARIOS - counts[0], counts[0] - counts[1], counts[1] - counts[2], counts[2]]
    place = np.digitize(total, np.array(LIMITS) - MARGIN)
    chosen = []
    for group, number in enumerate(wanted):
        rows = np.flatnonzero(usable & (place == group))
        rows, seen = rows[np.argsort(distance[rows], kind="stable")], set()
        for row in rows:  # une seule heure par jour : des membres vraiment différents
            if len(seen) == number:
                break
            if days[row] not in seen:
                seen.add(days[row])
                chosen.append(row)
    if len(chosen) < fc.SCENARIOS:
        return None
    members = table[chosen]
    return members[np.argsort(members[:, :fc.HORIZON].sum(axis=1), kind="stable")].T


def all_members(group, emission, emissions, errors, rain, observed_rain):
    """Membres de toutes les grandeurs d'une prévision : {grandeur : échéances x 25}. `rain` : membres de pluie rangés, ou None."""
    used = (emissions <= emission - pd.Timedelta(hours=fc.POINTS)) & (emissions >= emission - pd.Timedelta(days=fc.MARGIN_DAYS)) & near(emissions.hour, emission.hour)
    if used.sum() < fc.MARGIN_MIN:
        return {}
    cases = fc.pick_cases(errors["Temperature"][used])
    if cases is None:
        return {}
    found = {}
    for column in fc.SCENARIO_COLUMNS:
        members = fc.scenarios(group[column].to_numpy(dtype=float)[None, :], errors[column][used], cases)
        if members is not None:
            found[column] = members
    if rain is not None:
        # le membre le plus pluvieux suit la prévision passée la plus pluvieuse : les grandeurs restent cohérentes
        order = np.nan_to_num(observed_rain[used][cases])
        found["Rain"] = rain[:, np.argsort(np.argsort(order, kind="stable"), kind="stable")]
    for column, (low, high) in fc.MARGIN_LIMITS.items():
        if column in found and (low is not None or high is not None):
            found[column] = np.clip(found[column], low, high)
    if "GustStrength" in found and "WindStrength" in found:
        found["GustStrength"] = np.maximum(found["GustStrength"], found["WindStrength"])
    if fc.WIND_ANGLE in found:
        found[fc.WIND_ANGLE] = found[fc.WIND_ANGLE] % 360
    return found


def members_of(issue, hourly, features, past):
    """Membres de la V1.1.6 pour une émission dont les prévisions horaires sont calculées ; {} s'il manque des données."""
    chance, before = v117.risks_and_past(hourly, features, pd.DatetimeIndex([issue]))
    row = features.index.get_indexer(pd.DatetimeIndex([issue - essai.HOUR]))[0]
    if row < 0 or np.isnan(chance).any():
        return {}
    first = features.index + essai.HOUR
    allowed = near(first.hour, issue.hour) & (np.arange(len(first)) < row - fc.POINTS)  # pluie entièrement tombée avant l'émission
    table, total = rain_past(hourly)
    rain = rain_members(chance[0], before, table, total, allowed, first.normalize().to_numpy())
    emissions, errors, fallen = past
    group = pd.read_csv(v116.path_of(issue))
    return all_members(group, issue, emissions, errors, rain, fallen) if len(group) == fc.POINTS else {}


def crps(members, observed):
    """Erreur d'un ensemble (CRPS) : écart moyen des membres à l'observé, moins la moitié de leurs écarts entre eux."""
    ranked, number = np.sort(members, axis=-1), members.shape[-1]
    weight = (2 * np.arange(1, number + 1) - number - 1) / number ** 2
    return np.abs(ranked - observed[..., None]).mean(axis=-1) - (ranked * weight).sum(axis=-1)


def observations(hourly, issue):
    """Valeurs observées aux 25 échéances d'une émission."""
    hours = pd.DatetimeIndex([issue + lead * essai.HOUR for lead in range(fc.POINTS)])
    seen = {column: hourly[LETTERS[column]].reindex(hours).to_numpy(dtype=float) for column in LETTERS}
    seen[fc.WIND_ANGLE] = np.asarray(fc.observed_angle(hourly, hours), dtype=float)
    return seen


def score(members, seen):
    """Scores d'un ensemble sur une émission : erreur (crps_), part des heures dans la fourchette 80 % (dans_), risque (risque_)."""
    row = {}
    with np.errstate(all="ignore"):
        for column in [*fc.SCENARIO_COLUMNS, "Rain"]:
            values, truth = np.asarray(members[column], dtype=float), seen[column]
            if column == fc.WIND_ANGLE:
                values, truth = np.where(np.isnan(truth)[:, None], np.nan, fc.wrap(values - truth[:, None])), np.where(np.isnan(truth), np.nan, 0.0)
            kept = ~np.isnan(truth)
            if not kept.any():
                row[f"crps_{column}"] = row[f"dans_{column}"] = np.nan
                continue
            low, high = np.percentile(values[kept], [10, 90], axis=1)
            row[f"crps_{column}"] = crps(values[kept], truth[kept]).mean()
            row[f"dans_{column}"] = ((low - MARGIN <= truth[kept]) & (truth[kept] <= high + MARGIN)).mean()
    totals = np.asarray(members["Rain"], dtype=float)[:fc.HORIZON].sum(axis=0)
    fallen = seen["Rain"][:fc.HORIZON].sum()
    row["crps_RainTotal"] = float(crps(totals[None, :], np.array([fallen]))[0])
    warm, truth = np.asarray(members["Temperature"], dtype=float), seen["Temperature"]
    tests = {name: (totals >= limit - MARGIN, fallen >= limit - MARGIN) for name, limit in TOTALS.items()}
    tests |= {"chaud30": (warm.max(axis=0) >= 30, truth.max() >= 30), "chaud35": (warm.max(axis=0) >= 35, truth.max() >= 35), "gel": (warm.min(axis=0) <= 0, truth.min() <= 0)}
    for name, (chance, happened) in tests.items():
        missing = np.isnan(fallen) if name in TOTALS else np.isnan(truth).any()
        row[f"risque_{name}"], row[f"vu_{name}"] = (np.nan, np.nan) if missing else (chance.mean(), float(happened))
    return row


def score_row(issue, own, new, seen):
    """Une ligne du tableau des scores : les deux ensembles côte à côte."""
    row = {"emission": issue.strftime("%Y-%m-%d %H:%M")}
    for name, members in zip(VERSIONS, (own, new)):
        for key, value in score(members, seen).items():
            row[key if key.startswith("vu_") else f"{key}_{name}"] = value
    return row


def summary(table, days):
    """Scores moyens des deux ensembles et gain de la V1.1.6, avec sa marge (tirages par blocs de `days` jours)."""
    emission = pd.to_datetime(table["emission"])
    block = ((emission - emission.min()).dt.days // days).to_numpy()
    draws = np.random.default_rng(0).integers(0, block.max() + 1, (2000, block.max() + 1)) if block.max() >= 2 else None

    def compare(own, new, digits):
        kept = ~(np.isnan(own) | np.isnan(new))
        if not kept.any():
            return None
        entry = {"n": int(kept.sum()), "v11": round(float(own[kept].mean()), digits), "v117": round(float(new[kept].mean()), digits)}
        if own[kept].mean() > 0:
            entry["gain"] = round(100 * (1 - new[kept].mean() / own[kept].mean()), 1)
            if draws is not None:
                sums = [np.bincount(block[kept], values[kept], block.max() + 1)[draws].sum(axis=1) for values in (own, new)]
                useful = sums[0] > 0.05 * own[kept].sum()
                if useful.mean() > 0.9:
                    entry["marge"] = [round(float(v), 1) for v in np.percentile(100 * (1 - sums[1][useful] / sums[0][useful]), [2.5, 97.5])]
        return entry

    result = {"emissions": len(table), "debut": str(table["emission"].min())[:10], "fin": str(table["emission"].max())[:10], "erreur": {}, "risques": {}}
    for column in SCORES:
        entry = compare(*(table[f"crps_{column}_{name}"].to_numpy(dtype=float) for name in VERSIONS), 3)
        if entry and column != "RainTotal":
            entry["dans"] = [round(100 * float(table[f"dans_{column}_{name}"].mean())) for name in VERSIONS]
        result["erreur"][column] = entry
    for name in EVENTS:
        happened = table[f"vu_{name}"].to_numpy(dtype=float)
        chances = [table[f"risque_{name}_{version}"].to_numpy(dtype=float) for version in VERSIONS]
        entry = compare(*((chance - happened) ** 2 for chance in chances), 4)
        if entry:
            entry |= {"observe": round(100 * float(np.nanmean(happened)), 1), "annonce": [round(100 * float(np.nanmean(chance)), 1) for chance in chances]}
        result["risques"][name] = entry
    return result


def own_members(hourly, archive):
    """Membres de la V1.1.1 rejoués à partir de ses prévisions archivées : fonction émission -> {grandeur : échéances x 25}."""
    emissions = pd.DatetimeIndex(archive["emission"].to_numpy()[::fc.POINTS])
    errors, rain = {}, {}
    for column in [*fc.SCENARIO_COLUMNS, "Rain"]:
        predicted, observed, _ = fc.series(archive, hourly, column)
        predicted, observed = (np.asarray(values, dtype=float).reshape(-1, fc.POINTS) for values in (predicted, observed))
        if column == "Rain":
            rain = {"predicted": predicted, "observed": observed}
        else:
            errors[column] = np.asarray(fc.wrap(observed - predicted) if column == fc.WIND_ANGLE else observed - predicted, dtype=float)
    groups = dict(tuple(archive.groupby("emission")))

    def members(issue):
        close, ended = near(emissions.hour, issue.hour), emissions <= issue - pd.Timedelta(hours=fc.POINTS)
        used = close & ended & (emissions >= issue - pd.Timedelta(days=fc.MARGIN_DAYS))
        return fc.all_scenarios(groups[issue], errors, used, rain, emissions, close, ended) if used.sum() >= fc.MARGIN_MIN and issue in groups else {}
    return members


def replay(hourly):
    """Rejoue 2026 : écrit les prévisions V1.1.6 rejouées, puis compare les deux ensembles. Quelques minutes."""
    hourly = hourly[hourly.index < pd.Timestamp("2027-01-01")]
    archive = essai.archive(hourly)
    issues = pd.DatetimeIndex(sorted(archive["emission"].unique()))
    table = essai.replay(hourly, issues)["v15"][["emission", "echeance", *fc.SCORED]].copy()
    table["emission"] = pd.to_datetime(table["emission"]).dt.strftime("%Y-%m-%d %H:%M")
    table[fc.WIND_ANGLE] = table[fc.WIND_ANGLE].astype(int)
    table.to_csv(REPLAY, index=False, compression={"method": "gzip", "mtime": 0})
    return replay_scores(hourly, archive, issues)


def replay_scores(hourly, archive, issues):
    """Compare les deux ensembles sur 2026, à partir des prévisions V1.1.6 déjà rejouées."""
    past, features, own = past_data(hourly), fc.base_features(hourly), own_members(hourly, archive.reset_index(drop=True))
    groups = dict(tuple(past_forecasts().groupby("emission")))
    first = features.index + essai.HOUR
    table, total = rain_past(hourly)
    days, rows = first.normalize().to_numpy(), []
    for month in range(1, 13):  # régressions du risque réapprises chaque mois, sur le passé seulement
        batch = issues[issues.month == month]
        if not len(batch):
            continue
        chances, before = v117.risks_and_past(hourly, features, batch)
        start = features.index.get_indexer(batch[:1] - essai.HOUR)[0]
        for issue, chance in zip(batch, chances):
            if issue not in groups:
                continue
            allowed = near(first.hour, issue.hour) & (np.arange(len(first)) < start - fc.POINTS)
            new = all_members(groups[issue], issue, past[0], past[1], rain_members(chance, before, table, total, allowed, days), past[2])
            old = own(issue)
            if len(new) == len(old) == len(fc.SCENARIO_COLUMNS) + 1:
                rows.append(score_row(issue, old, new, observations(hourly, issue)))
    return summary(pd.DataFrame(rows), 7)


def past_data(hourly):
    """Prévisions V1.1.6 terminées : (émissions, erreurs, pluie tombée sur les 24 h de chacune)."""
    emissions, errors = past_errors(past_forecasts(), hourly)
    fallen = hourly["R"].rolling(fc.HORIZON, min_periods=fc.HORIZON).sum().reindex(emissions + (fc.HORIZON - 1) * essai.HOUR).to_numpy()
    return emissions, errors, fallen


def write_members(hourly, now):
    """Écrit les membres qui manquent, au même format que les marges de la V1.1.1."""
    limit, past, features = now - pd.Timedelta(days=fc.MARGIN_KEPT), None, None
    for issue in pd.date_range(max(v116.START, limit.ceil("D")), now, freq="3h"):
        if path_of(issue).exists() or not v116.path_of(issue).exists():
            continue
        if past is None:
            past, features = past_data(hourly), fc.base_features(hourly)
        members = members_of(issue, hourly, features, past)
        if not members:
            continue
        bounds = {column: np.percentile(members[column], [10, 90], axis=1).round(1).tolist() for column in fc.MARGIN_LIMITS if column in members}
        content = {"emission": issue.strftime("%Y-%m-%d %H:%M"), "variables": {column: {"bas": low, "haut": high} for column, (low, high) in bounds.items()},
                   "scenarios": {column: fc.compact(column, values) for column, values in members.items()}}
        path_of(issue).parent.mkdir(parents=True, exist_ok=True)
        path_of(issue).write_text(json.dumps(content, separators=(",", ":")))
        print(f"Membres V1.1.6 écrits : {path_of(issue).relative_to(fc.ROOT)}")


def update_scores(hourly):
    """Ajoute les émissions terminées au tableau des scores, puis allège les membres de plus de 30 jours déjà notés."""
    table = pd.read_csv(TABLE) if TABLE.exists() else pd.DataFrame(columns=["emission"])
    known, rows = set(table["emission"]), []
    for path in sorted(FOLDER.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.json")):
        issue = pd.Timestamp(f"{path.stem[:10]} {path.stem[11:13]}:00")
        if issue.strftime("%Y-%m-%d %H:%M") in known or issue + fc.HORIZON * essai.HOUR > hourly.index[-1]:
            continue
        own = fc.OUT / "marges" / path.relative_to(FOLDER)
        both = [json.loads(name.read_text()).get("scenarios") if name.exists() else None for name in (own, path)]
        if all(both) and len(both[0]) == len(both[1]) == len(fc.SCENARIO_COLUMNS) + 1:
            rows.append(score_row(issue, *both, observations(hourly, issue)))
    if rows:
        table = pd.concat([table, pd.DataFrame(rows)], ignore_index=True) if len(table) else pd.DataFrame(rows)
        table = table.sort_values("emission").reset_index(drop=True)
        TABLE.parent.mkdir(parents=True, exist_ok=True)
        table.round(4).to_csv(TABLE, index=False)
    return table


def drop_old(now, folder=FOLDER):
    """Retire les membres de plus de MARGIN_KEPT jours ; les fourchettes restent."""
    limit = fc.forecast_path(now - pd.Timedelta(days=fc.MARGIN_KEPT)).stem
    for path in folder.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.json"):
        if path.stem < limit:
            content = json.loads(path.read_text())
            if content.pop("scenarios", None):
                path.write_text(json.dumps(content, separators=(",", ":")))


def main():
    """Calcule les membres qui manquent, puis met à jour la comparaison avec ceux de la V1.1.1."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--rejeu", action="store_true", help="rejoue aussi l'année 2026")
    args = parser.parse_args()
    now, hourly = v116.now_paris(), fc.load_hourly()
    hourly = hourly[hourly.index < now.floor("h")]  # l'heure en cours est incomplète
    previous = json.loads(RESULT.read_text()) if RESULT.exists() else {}
    played = replay(hourly) if args.rejeu else previous.get("rejeu")
    write_members(hourly, now)
    table = update_scores(hourly)
    drop_old(now)
    january = table[(table["emission"] >= v116.START.strftime("%Y-%m-%d %H:%M")) & (table["emission"] <= v116.END.strftime("%Y-%m-%d %H:%M"))].reset_index(drop=True)
    content = {"fait": now.strftime("%Y-%m-%d %H:%M"), "rejeu": played, "direct": summary(january, 3) if len(january) else None}
    RESULT.write_text(json.dumps(content, separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    main()
