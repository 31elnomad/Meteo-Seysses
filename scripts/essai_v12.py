"""Essais V1.2 à V1.4 : la même régression ridge que la V1.1, avec le soleil, la saison, puis le réseau. La V1.1 n'est pas modifiée.

Toutes les émissions archivées depuis janvier 2026 sont rejouées : à chaque fois, la régression n'apprend que sur les
observations disponibles avant l'émission. Les versions sont jugées sur les mêmes heures :
  V1.1            les variables actuelles ;
  V1.2            + heure du lever, heure du coucher et durée du jour (à la date prévue) ;
  V1.2 soleil     + course du soleil : hauteur à l'émission, à l'heure prévue, et somme des hauteurs entre les deux ;
  V1.3            les variables de la V1.2 soleil, dont le poids change avec la saison : chacune est aussi multipliée par le
                  cosinus et le sinus de la date. Forme choisie sur janvier à juin 2026, à vérifier sur juillet à décembre ;
  V1.4            la V1.3, avec une régression par réseau (heure d'émission) : elle n'apprend que sur les situations parties
                  de la même heure, à une heure près. Forme choisie de la même façon.
Résultat : data/previsions/essai-v1-2.json, affiché par pages/essai-v1-2.html.

Refaire une régression complète à chaque émission prendrait des heures. On additionne donc les sommes (moyennes,
covariances) au fil du temps : le calcul est exactement le même, en quelques minutes.
Lancer : python scripts/essai_v12.py
"""
import json
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

import forecast as fc

LATITUDE, LONGITUDE = 43.515, 1.337  # Seysses
VERSIONS = ("v11", "v12", "v12s", "v13", "v14")
HOUR = pd.Timedelta(hours=1)
TARGETS = [(column, key, transform) for column, (key, transform) in fc.VARIABLES.items()] + [(key, key, None) for key in fc.WIND_COMPONENTS]


def sun(index):
    """Lever, coucher (heure de Paris, en heures), durée du jour (h) et sinus de la hauteur du soleil, pour des heures de Paris."""
    utc = index.tz_localize("Europe/Paris", ambiguous=np.zeros(len(index), dtype=bool), nonexistent="shift_forward").tz_convert("UTC")
    shift = (index - utc.tz_localize(None)).total_seconds().to_numpy() / 3600
    shift = np.where(np.isin(shift, (1, 2)), shift, 2)  # l'heure sautée fin mars
    day = index.dayofyear.to_numpy() + 0.0
    angle = 2 * np.pi * (day - 1) / 365.25
    # équation du temps (minutes) et déclinaison : formules de Spencer
    equation = 229.18 * (0.000075 + 0.001868 * np.cos(angle) - 0.032077 * np.sin(angle) - 0.014615 * np.cos(2 * angle) - 0.040849 * np.sin(2 * angle))
    tilt = (0.006918 - 0.399912 * np.cos(angle) + 0.070257 * np.sin(angle) - 0.006758 * np.cos(2 * angle) + 0.000907 * np.sin(2 * angle)
            - 0.002697 * np.cos(3 * angle) + 0.00148 * np.sin(3 * angle))
    latitude = np.radians(LATITUDE)
    half = np.degrees(np.arccos((np.sin(np.radians(-0.833)) - np.sin(latitude) * np.sin(tilt)) / (np.cos(latitude) * np.cos(tilt)))) / 15
    noon = 12 - LONGITUDE / 15 - equation / 60 + shift  # midi solaire, heure de Paris
    hour = np.radians(15 * (index.hour.to_numpy() + 0.5 - noon))  # milieu de l'heure
    height = np.sin(latitude) * np.sin(tilt) + np.cos(latitude) * np.cos(tilt) * np.cos(hour)
    return noon - half, noon + half, 2 * half, np.maximum(height, 0)


def inputs(base, first, lead, version):
    """Variables explicatives ; `first` est la première heure prévue, `lead` l'échéance. V1.1, puis le soleil selon la version."""
    target = first + lead * HOUR
    columns = [base, fc.calendar(target)]
    if version != "v11":
        rise, fall, length, height = sun(target)
        columns.append(np.column_stack([rise, fall, length]))
        if version in ("v12s", "v13", "v14"):
            heights = [sun(first + k * HOUR)[3] for k in range(lead + 1)]
            columns.append(np.column_stack([heights[0], height, np.sum(heights, axis=0)]))
    return np.column_stack(columns)


def by_season(x, target):
    """Poids variables dans l'année : chaque variable, puis la même multipliée par le cosinus et par le sinus de la date."""
    year = 2 * np.pi * target.dayofyear.to_numpy() / 366
    return np.column_stack([x, x * np.cos(year)[:, None], x * np.sin(year)[:, None]])


def solve(table, ends, now):
    """Régression ridge à chaque émission i, apprise sur les lignes avant ends[i] ; colonnes : présence, cible, variables."""
    size = table.shape[1] - 2
    gram = table[:ends[0]].T @ table[:ends[0]]
    out, previous = np.empty(len(ends)), ends[0]
    for i, end in enumerate(ends):
        if end > previous:
            gram = gram + table[previous:end].T @ table[previous:end]
            previous = end
        n, mean_y, mean = gram[0, 0], gram[0, 1] / gram[0, 0], gram[0, 2:] / gram[0, 0]
        cov = gram[2:, 2:] - n * np.outer(mean, mean)
        scale = np.sqrt(np.clip(np.diag(cov), 0, None) / n)
        scale[~(scale > 1e-9)] = 1  # une variable constante ne compte pas
        weights = np.linalg.solve(cov / np.outer(scale, scale) + fc.RIDGE * np.eye(size), (gram[1, 2:] - n * mean * mean_y) / scale)
        out[i] = mean_y + ((now[i] - mean) / scale) @ weights
    return out


def run_lead(job):
    """Une échéance : prévisions de toutes les grandeurs, pour chaque version et chaque émission."""
    hourly, features, issues, lead = job
    step = lead + 1
    base, filled = features.to_numpy(), features.ffill().to_numpy()
    position = features.index.get_indexer(issues - HOUR)  # dernière heure observée
    result = {}
    for version in VERSIONS:
        x = inputs(base, features.index + HOUR, lead, version)
        now = inputs(filled[position], issues, lead, version)
        known = ~np.isnan(x).any(axis=1)
        # variables centrées et réduites d'après le passé antérieur au premier essai
        before = known & (np.arange(len(x)) <= position[0])
        center, width = x[before].mean(axis=0), x[before].std(axis=0)
        width[~(width > 1e-9)] = 1
        x, now = (x - center) / width, (now - center) / width
        if version in ("v13", "v14"):
            x, now = by_season(x, features.index + HOUR + lead * HOUR), by_season(now, issues + lead * HOUR)
        predictions = {}
        for name, key, transform in TARGETS:
            y = hourly[key].shift(-step).to_numpy()
            if transform == "log1p":
                y = np.log1p(np.clip(y, 0, None))
            valid = known & ~np.isnan(y)
            xv, yv = np.where(valid[:, None], x, 0), np.where(valid, y, 0)
            # une ligne sert à l'apprentissage si l'heure qu'elle prévoit est déjà observée à l'émission
            ends, table = position - step + 1, np.column_stack([valid, yv, xv])
            if version != "v14":
                out = solve(table, ends, now)
            else:
                out, starts = np.empty(len(issues)), (features.index + HOUR).hour.to_numpy()
                for hour in np.unique(issues.hour):
                    mine, away = issues.hour == hour, np.abs(starts - hour)
                    out[mine] = solve(table * (np.minimum(away, 24 - away) <= 1)[:, None], ends[mine], now[mine])
            predictions[name] = np.expm1(out) if transform == "log1p" else out
        predictions["Humidity"] = np.clip(predictions["Humidity"], 0, 100)
        for name in ("WindStrength", "GustStrength", "Rain"):
            predictions[name] = np.maximum(predictions[name], 0)
        table = {name: np.round(predictions[name], 1) for name in fc.VARIABLES}
        table["GustStrength"] = np.maximum(table["GustStrength"], table["WindStrength"])
        u, v = (predictions[key] for key in fc.WIND_COMPONENTS)
        table[fc.WIND_ANGLE] = np.round(np.degrees(np.arctan2(u, v))) % 360
        result[version] = pd.DataFrame({"emission": issues, "heure": issues + lead * HOUR, "echeance": lead, **table})
    return result


def replay(hourly, issues):
    """Rejoue toutes les émissions, une échéance par processus."""
    features = fc.base_features(hourly)
    with ProcessPoolExecutor() as pool:
        parts = list(pool.map(run_lead, [(hourly, features, issues, lead) for lead in range(fc.POINTS)]))
    return {version: pd.concat([part[version] for part in parts]).sort_values(["emission", "echeance"]).reset_index(drop=True) for version in VERSIONS}


def archive(hourly):
    """Prévisions V1.1 archivées et terminées."""
    frames = [pd.read_csv(path) for path in sorted(fc.OUT.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))]
    table = pd.concat(frames, ignore_index=True)
    table["emission"], table["heure"] = pd.to_datetime(table["emission"]), pd.to_datetime(table["heure"])
    return fc.complete_forecasts(table, hourly).sort_values(["emission", "echeance"]).reset_index(drop=True)


def rmse(errors):
    """Racine de la moyenne des carrés, ou None s'il manque des données."""
    errors = errors[~np.isnan(errors)]
    return round(float(np.sqrt((errors ** 2).mean())), 4) if len(errors) else None


def spread(reference, other, weeks, draws=1000):
    """Fourchette à 95 % du gain (%) d'une version sur la V1.1 : on retire au sort des semaines entières, 1000 fois."""
    table = pd.DataFrame({"a": reference ** 2, "b": other ** 2, "week": weeks}).dropna().groupby("week")[["a", "b"]].sum().to_numpy()
    picks = np.random.default_rng(0).integers(0, len(table), (draws, len(table)))
    sums = table[picks].sum(axis=1)
    return [round(float(v), 2) for v in np.percentile(100 * (1 - np.sqrt(sums[:, 1] / sums[:, 0])), [2.5, 97.5])]


def compare(tables, hourly):
    """Scores des trois versions, grandeur par grandeur."""
    first = tables["v11"]
    leads, months = first["echeance"].to_numpy(), first["emission"].dt.strftime("%Y-%m").to_numpy()
    runs = first["emission"].dt.hour.to_numpy()
    hours, weeks = first["heure"].dt.hour.to_numpy(), first["emission"].dt.strftime("%G-%V").to_numpy()
    models = fc.load_nwp(sorted(first["emission"].unique()))
    result = {}
    for column in fc.SCORED:
        errors = {}
        for version, table in tables.items():
            predicted, observed, _ = fc.series(table, hourly, column)
            errors[version] = np.asarray(fc.wrap(predicted - observed) if column == fc.WIND_ANGLE else predicted - observed, dtype=float)
        names = sorted(set(months))
        entry = {"n": int((~np.isnan(errors["v11"])).sum()), "versions": {}, "mois": names, "communes": {}}
        for version, error in errors.items():
            entry["versions"][version] = {
                "rmse": rmse(error), "mae": round(float(np.nanmean(np.abs(error))), 4), "biais": round(float(np.nanmean(error)), 4),
                "echeances": [rmse(error[leads == lead]) for lead in range(fc.POINTS)],
                "mois": [rmse(error[months == name]) for name in names],
                "reseaux": [rmse(error[runs == hour]) for hour in range(0, 24, 3)],
                "biais_heures": [round(float(np.nanmean(error[hours == hour])), 3) for hour in range(24)]}
            if version != "v11":
                entry["versions"][version]["gain"] = round(100 * (1 - rmse(error) / rmse(errors["v11"])), 2)
                entry["versions"][version]["fourchette"] = spread(errors["v11"], error, weeks)
                # seconde moitié de l'année, qui n'a pas servi à choisir la forme des V1.3 et V1.4
                late = months >= "2026-07"
                entry["versions"][version]["second"] = [round(100 * (1 - rmse(error[late]) / rmse(errors["v11"][late])), 2),
                                                        *spread(errors["v11"][late], error[late], weeks[late])]
        # AROME et ARPEGE, sur les émissions où ils existent
        keys = first[["emission", "echeance"]]
        others = {name: keys.merge(table, on=["emission", "echeance"], how="left")[column].to_numpy(dtype=float) for name, table in models.items()}
        if others:
            _, observed, _ = fc.series(first, hourly, column)
            gaps = {name: np.asarray(fc.wrap(v - observed) if column == fc.WIND_ANGLE else v - observed, dtype=float) for name, v in others.items()}
            ok = np.all([~np.isnan(v) for v in [*gaps.values(), errors["v11"]]], axis=0)
            entry["communes"] = {"previsions": int(first.loc[ok, "emission"].nunique()),
                                 **{name: rmse(v[ok]) for name, v in {**errors, **gaps}.items()}}
        result[column] = entry
    return result


def extremes(tables, hourly):
    """Minimum et maximum sur 24 h : erreurs, et biais les jours chauds ou froids."""
    shape = (-1, fc.POINTS)
    observed = hourly["T"].reindex(tables["v11"]["heure"]).to_numpy().reshape(shape)
    low, high = observed.min(axis=1), observed.max(axis=1)
    cases = {"tmin": (np.min, low, np.ones(len(low), dtype=bool)), "tmax": (np.max, high, np.ones(len(low), dtype=bool)),
             "chaud": (np.max, high, high >= 35), "froid": (np.min, low, low <= 0)}
    result = {}
    for name, (pick, truth, chosen) in cases.items():
        result[name] = {"n": int(chosen.sum())}
        for version, table in tables.items():
            error = (pick(table["Temperature"].to_numpy().reshape(shape), axis=1) - truth)[chosen]
            result[name][version] = {"rmse": rmse(error), "biais": round(float(np.nanmean(error)), 2)}
    return result


def main():
    """Rejoue les trois versions et écrit les résultats."""
    now = pd.Timestamp(datetime.now(ZoneInfo("Europe/Paris")).replace(tzinfo=None)).floor("h")
    hourly = fc.load_hourly()
    hourly = hourly[hourly.index < now]
    archived = archive(hourly)
    issues = pd.DatetimeIndex(sorted(archived["emission"].unique()))
    tables = replay(hourly, issues)
    gap = float(np.abs(tables["v11"]["Temperature"] - archived["Temperature"]).mean())
    content = {"fait": now.strftime("%Y-%m-%d"), "debut": issues[0].strftime("%Y-%m-%d"), "fin": issues[-1].strftime("%Y-%m-%d"),
               "previsions": len(issues), "ecart_archive": round(gap, 4), "variables": compare(tables, hourly), "extremes": extremes(tables, hourly)}
    (fc.OUT / "essai-v1-2.json").write_text(json.dumps(content, separators=(",", ":")))
    for column, entry in content["variables"].items():
        print(column, {version: (item["rmse"], item.get("gain"), item.get("fourchette")) for version, item in entry["versions"].items()}, entry["communes"])
    print(content["extremes"])


if __name__ == "__main__":
    main()
