"""Essais V1.1.2 à V1.1.6 : la même régression ridge que la V1.1.1, avec le soleil, la saison, puis le réseau. La V1.1.1 n'est pas modifiée.

Toutes les émissions archivées depuis janvier 2026 sont rejouées : à chaque fois, la régression n'apprend que sur les
observations disponibles avant l'émission. Les versions sont jugées sur les mêmes heures :
  V1.1.1            les variables actuelles ;
  V1.1.2            + heure du lever, heure du coucher et durée du jour (à la date prévue) ;
  V1.1.3     + course du soleil : hauteur à l'émission, à l'heure prévue, et somme des hauteurs entre les deux ;
  V1.1.4            les variables de la V1.1.3, dont le poids change avec la saison : chacune est aussi multipliée par le
                  cosinus et le sinus de la date. Forme choisie sur janvier à juin 2026, à vérifier sur juillet à décembre ;
  V1.1.5            la V1.1.4, avec une régression par réseau (heure d'émission) : elle n'apprend que sur les situations parties
                  de la même heure, à une heure près. Forme choisie de la même façon ;
  V1.1.6            la V1.1.5, avec la pluie en deux étapes : une régression logistique donne la probabilité de pluie dans l'heure
                  (0,1 mm ou plus), une régression ridge apprise sur les seules heures de pluie donne la quantité.
La V1.2.2 (autre méthode) est rejouée à part, par scripts/essai_v121.py et essai_v122.py (pluie) ; ses prévisions sont lues ici et jugées comme les autres.
Les scores sont donnés sur toute la période, par saison et par mois, avec les taux d'occurrence des températures et de la pluie.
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
VERSIONS = ("v11", "v12", "v12s", "v13", "v14", "v15")
OTHER = fc.OUT / "v1-2-1" / "rejeu-2026.csv.gz"  # V1.2.2 rejouée
WET = 0.1  # mm dans l'heure : au-dessous, il ne pleut pas
RAIN_RIDGE = 100.0  # réglage des deux régressions de la pluie (V1.1.6), choisi sur janvier à juin 2026
HOUR = pd.Timedelta(hours=1)
# Cas dont on compte la fréquence : grandeur, sens et seuil. Les deux premières grandeurs se comptent en heures, les autres en prévisions de 24 h
CASES = {"heure_t": ("<=", (0, 5), ">=", (20, 25, 30, 35)), "heure_pluie": ("<=", (), ">=", (0.1, 0.5, 1, 2, 5)),
         "tmin": ("<=", (0, 5), ">=", (20,)), "tmax": ("<=", (5,), ">=", (25, 30, 35)), "cumul": ("<=", (), ">=", (0.1, 1, 5, 10))}
BANDS = np.array([0, 5, 10, 15, 20, 25, 30, 35])  # limites des tranches de température (°C)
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
    """Variables explicatives ; `first` est la première heure prévue, `lead` l'échéance. V1.1.1, puis le soleil selon la version."""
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


def logistic(x, y, penalty=RAIN_RIDGE):
    """Régression logistique avec pénalité ridge (méthode de Newton) : poids, la constante en premier ; y vaut 0 ou 1."""
    x = np.column_stack([np.ones(len(x)), x])
    ridge, weights = penalty * np.eye(x.shape[1]), np.zeros(x.shape[1])
    ridge[0, 0] = 0
    weights[0] = np.log(y.mean() / (1 - y.mean()))

    def cost(w):
        z = x @ w
        return np.logaddexp(0, z).sum() - y @ z + 0.5 * w @ ridge @ w

    current = cost(weights)
    for _ in range(50):
        chance = 1 / (1 + np.exp(-np.clip(x @ weights, -500, 500)))
        step = np.linalg.solve((x * (chance * (1 - chance))[:, None]).T @ x + ridge, x.T @ (y - chance) - ridge @ weights)
        size = 1.0
        while size > 1e-6 and cost(weights + size * step) > current:  # un pas trop grand ferait diverger le calcul
            size /= 2
        weights = weights + size * step
        previous, current = current, cost(weights)
        if previous - current < 1e-3:
            break
    return weights


def two_steps(x, now, rain, ends, months):
    """Pluie de la V1.1.6 : (quantité, probabilité) à chaque émission. Les deux régressions sont refaites au début de chaque mois."""
    amount, chance = np.empty(len(now)), np.empty(len(now))
    for month in np.unique(months):
        mine = months == month
        past = np.arange(len(x)) < ends[mine][0]
        known = past & ~np.isnan(x).any(axis=1) & ~np.isnan(rain)
        wet = known & (rain >= WET)
        weights = logistic(x[known], (rain[known] >= WET).astype(float))
        score = weights[0] + now[mine] @ weights[1:]
        chance[mine] = 1 / (1 + np.exp(-np.clip(score, -500, 500)))
        # il pleut si la probabilité dépasse un seuil : celui qui donne, dans le passé, autant d'heures de pluie qu'observé
        limit = np.quantile(weights[0] + x[known] @ weights[1:], 1 - wet.sum() / known.sum())
        design = np.column_stack([np.ones(wet.sum()), x[wet]])
        ridge = RAIN_RIDGE * np.eye(design.shape[1])
        ridge[0, 0] = 0
        slopes = np.linalg.solve(design.T @ design + ridge, design.T @ rain[wet])
        quantity = np.maximum(slopes[0] + now[mine] @ slopes[1:], WET)
        # la quantité est pondérée par la probabilité : c'est ce qui se trompe le moins en moyenne
        amount[mine] = np.where(score >= limit, np.maximum(chance[mine] * quantity, WET), 0)
    return amount, chance


def run_lead(job):
    """Une échéance : prévisions de toutes les grandeurs, pour chaque version et chaque émission.

    job : (relevés horaires, variables, émissions, échéance), et si besoin la liste des versions voulues ; la V1.1.6 est toujours faite."""
    hourly, features, issues, lead, *wanted = job
    wanted = wanted[0] if wanted else VERSIONS[:-1]
    step = lead + 1
    base, filled = features.to_numpy(), features.ffill().to_numpy()
    position = features.index.get_indexer(issues - HOUR)  # dernière heure observée
    result = {}
    for version in VERSIONS[:-1]:
        if version not in (*wanted, "v13"):
            continue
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
        if version == "v13":  # mêmes variables pour la pluie de la V1.1.6
            rain, chance = two_steps(x, now, hourly["R"].shift(-step).to_numpy(), position - step + 1, issues.strftime("%Y-%m").to_numpy())
        if version not in wanted:
            continue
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
    result["v15"] = result["v14"].assign(Rain=np.round(rain, 1), chance=chance)  # la V1.1.5, sauf la pluie
    return result


def replay(hourly, issues):
    """Rejoue toutes les émissions, une échéance par processus."""
    features = fc.base_features(hourly)
    with ProcessPoolExecutor() as pool:
        parts = list(pool.map(run_lead, [(hourly, features, issues, lead) for lead in range(fc.POINTS)]))
    return {version: pd.concat([part[version] for part in parts]).sort_values(["emission", "echeance"]).reset_index(drop=True) for version in VERSIONS}


def archive(hourly):
    """Prévisions V1.1.1 archivées et terminées."""
    frames = [pd.read_csv(path) for path in sorted(fc.OUT.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))]
    table = pd.concat(frames, ignore_index=True)
    table["emission"], table["heure"] = pd.to_datetime(table["emission"]), pd.to_datetime(table["heure"])
    return fc.complete_forecasts(table, hourly).sort_values(["emission", "echeance"]).reset_index(drop=True)


def rmse(errors):
    """Racine de la moyenne des carrés, ou None s'il manque des données."""
    errors = errors[~np.isnan(errors)]
    return round(float(np.sqrt((errors ** 2).mean())), 4) if len(errors) else None


def spread(reference, other, weeks, draws=1000):
    """Fourchette à 95 % du gain (%) d'une version sur la V1.1.1 : on retire au sort des semaines entières
    (des blocs de trois jours pour un mois), 1000 fois."""
    if not len(reference):
        return [0.0, 0.0]
    table = pd.DataFrame({"a": reference ** 2, "b": other ** 2, "week": weeks}).dropna().groupby("week")[["a", "b"]].sum().to_numpy()
    picks = np.random.default_rng(0).integers(0, len(table), (draws, len(table)))
    sums = table[picks].sum(axis=1)
    sums = sums[sums[:, 0] > 0.05 * table[:, 0].sum()]  # un mois sec peut donner un tirage presque sans pluie
    return [round(float(v), 2) for v in np.percentile(100 * (1 - np.sqrt(sums[:, 1] / sums[:, 0])), [2.5, 97.5])]


def compare(tables, hourly, models, kind="total"):
    """Scores de toutes les versions, grandeur par grandeur, sur une période (kind : total, saison ou mois)."""
    first = tables["v11"]
    leads, months = first["echeance"].to_numpy(), first["emission"].dt.strftime("%Y-%m").to_numpy()
    runs = first["emission"].dt.hour.to_numpy()
    hours, weeks = first["heure"].dt.hour.to_numpy(), first["emission"].dt.strftime("%G-%V").to_numpy()
    if kind == "mois":
        weeks = ((first["emission"] - first["emission"].min().normalize()).dt.days // 3).to_numpy()
    result = {}
    for column in fc.SCORED:
        errors = {}
        for version, table in tables.items():
            if version == "v15" and column != "Rain":
                continue  # identique à la V1.1.5
            predicted, observed, _ = fc.series(table, hourly, column)
            errors[version] = np.asarray(fc.wrap(predicted - observed) if column == fc.WIND_ANGLE else predicted - observed, dtype=float)
        names = sorted(set(months))
        entry = {"n": int((~np.isnan(errors["v11"])).sum()), "versions": {}, "communes": {}}
        if kind == "total":
            entry["mois"] = names
        for version, error in errors.items():
            entry["versions"][version] = {
                "rmse": rmse(error), "mae": round(float(np.nanmean(np.abs(error))), 4), "biais": round(float(np.nanmean(error)), 4),
                "echeances": [rmse(error[leads == lead]) for lead in range(fc.POINTS)],
                "reseaux": [rmse(error[runs == hour]) for hour in range(0, 24, 3)],
                "biais_heures": [round(float(np.nanmean(error[hours == hour])), 3) for hour in range(24)]}
            if kind == "total":
                entry["versions"][version]["mois"] = [rmse(error[months == name]) for name in names]
            if version != "v11":
                entry["versions"][version]["gain"] = round(100 * (1 - rmse(error) / rmse(errors["v11"])), 2)
                entry["versions"][version]["fourchette"] = spread(errors["v11"], error, weeks)
                # seconde moitié de l'année, qui n'a pas servi à choisir la forme des V1.1.4 et V1.1.5
                if kind == "total":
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
            if ok.any():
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
            if version == "v15":
                continue
            error = (pick(table["Temperature"].to_numpy().reshape(shape), axis=1) - truth)[chosen]
            result[name][version] = {"rmse": rmse(error), "biais": round(float(np.nanmean(error)), 2) if len(error) else None}
    return result


def frequencies(temperature, rain):
    """Taux d'occurrence (%) de chaque cas, pour des tableaux prévisions x échéances ; "tranches" : part des heures par tranche de 5 °C."""
    total = np.round(rain[:, :24].sum(axis=1), 1)  # avant d'arrondir les heures : la V1.2.2 a des centièmes de mm
    temperature, rain = np.round(temperature, 1), np.round(rain, 1)
    values = {"heure_t": temperature, "heure_pluie": rain, "tmin": temperature.min(axis=1), "tmax": temperature.max(axis=1),
              "cumul": total}
    result = {name: [round(100 * float(np.mean(values[name] <= limit)), 2) for limit in low]
              + [round(100 * float(np.mean(values[name] >= limit)), 2) for limit in high] for name, (_, low, _, high) in CASES.items()}
    counts = np.bincount(np.digitize(temperature.ravel(), BANDS), minlength=len(BANDS) + 1)
    result["tranches"] = [round(100 * float(count) / temperature.size, 2) for count in counts]
    return result


def detection(predicted, observed):
    """Pluie oui ou non, heure par heure (%) : pluies trouvées, fausses alertes, et score CSI ; None si le cas n'existe pas."""
    predicted, observed = np.round(predicted, 1) >= WET, np.round(observed, 1) >= WET
    hits = float((predicted & observed).sum())
    counts = (float(observed.sum()), float(predicted.sum()), float((predicted | observed).sum()))
    return [round(100 * (hits if i != 1 else count - hits) / count, 1) if count else None for i, count in enumerate(counts)]


def reliability(chance, observed):
    """Qualité de la probabilité de pluie de la V1.1.6 : par classe, probabilité moyenne, fréquence observée et nombre d'heures."""
    wet, chance = (np.round(observed, 1) >= WET).ravel(), chance.ravel()
    place = np.digitize(chance, [0.05, 0.1, 0.2, 0.3, 0.4, 0.5])
    groups = [[round(100 * float(chance[place == k].mean()), 1), round(100 * float(wet[place == k].mean()), 1), int((place == k).sum())]
              for k in range(7) if (place == k).sum() >= 30]
    return {"classes": groups, "frequence": round(100 * float(wet.mean()), 1)}


def occurrences(tables, hourly, models):
    """Taux d'occurrence observés et prévus : sur toutes les prévisions, puis sur celles où AROME et ARPEGE existent."""
    first = tables["v11"]
    keys, shape = first[["emission", "echeance", "heure"]], (-1, fc.POINTS)
    truth = pd.DataFrame({"Temperature": hourly["T"].reindex(first["heure"]).to_numpy(), "Rain": hourly["R"].reindex(first["heure"]).to_numpy()})
    others = {name: keys.merge(table, on=["emission", "echeance"], how="left") for name, table in models.items()}
    grids = {name: [table[column].to_numpy(dtype=float).reshape(shape) for column in ("Temperature", "Rain")]
             for name, table in {"obs": truth, **tables, **others}.items()}
    chosen = np.all([~np.isnan(grid).any(axis=1) for pair in grids.values() for grid in pair], axis=0)
    result = {"toutes": {name: frequencies(*grids[name]) for name in ("obs", *tables)}, "communes": {}}
    result["toutes"] = {name: {**entry, "pluie": detection(grids[name][1], grids["obs"][1])} for name, entry in result["toutes"].items()}
    result["fiabilite"] = reliability(tables["v15"]["chance"].to_numpy(), truth["Rain"].to_numpy())
    if others and chosen.any():
        result["communes"] = {name: {**frequencies(*(grid[chosen] for grid in pair)), "pluie": detection(pair[1][chosen], grids["obs"][1][chosen])}
                              for name, pair in grids.items()}
    return result


def period(tables, hourly, models, kind):
    """Tous les résultats d'une période."""
    return {"previsions": int(tables["v11"]["emission"].nunique()), "variables": compare(tables, hourly, models, kind),
            "extremes": extremes(tables, hourly), "occurrences": occurrences(tables, hourly, models)}


def periods(tables, hourly):
    """Résultats sur toutes les émissions, puis par saison et par mois (date d'émission) : {nom: résultats}."""
    emissions = tables["v11"]["emission"]
    models = fc.load_nwp(sorted(emissions.unique()))
    result = {"total": period(tables, hourly, models, "total")}
    for kind, names in (("saison", emissions.map(fc.season_name)), ("mois", emissions.dt.strftime("%Y-%m"))):
        for name in names.unique():
            chosen = (names == name).to_numpy()
            part = {version: table[chosen].reset_index(drop=True) for version, table in tables.items()}
            here = {source: table[table["emission"].isin(part["v11"]["emission"])] for source, table in models.items()}
            result[name] = period(part, hourly, {source: table for source, table in here.items() if len(table)}, kind)
    return result


def other_method(tables):
    """V1.2.2 rejouée par essai_v121.py, rangée comme les autres versions ; None si elle manque ou ne couvre pas les mêmes émissions."""
    if not OTHER.exists():
        return None
    table = tables["v15"][["emission", "heure", "echeance"]].merge(pd.read_csv(OTHER, parse_dates=["emission"]), on=["emission", "echeance"], how="left")
    return None if table["Temperature"].isna().any() else table


def face_to_face(tables, hourly):
    """La V1.2.2 face à la V1.1.6 : gain de chaque grandeur, sur l'année puis de juillet à décembre, et risque des premières heures (Brier)."""
    first, other = tables["v14"], tables["v121"]
    weeks, late = first["emission"].dt.strftime("%G-%V").to_numpy(), (first["emission"].dt.month > 6).to_numpy()
    result = {"variables": {}, "risque": []}

    def gains(own, new):
        return [[round(100 * (1 - float(np.sqrt(np.nansum(new[part] ** 2) / np.nansum(own[part] ** 2)))), 1), *spread(own[part], new[part], weeks[part])]
                for part in (np.ones(len(own), dtype=bool), late)]
    for column in fc.SCORED:
        if column == "Rain":
            continue
        errors = []
        for table in (first, other):
            predicted, observed, _ = fc.series(table, hourly, column)
            errors.append(np.asarray(fc.wrap(predicted - observed) if column == fc.WIND_ANGLE else predicted - observed, dtype=float))
        result["variables"][column] = gains(*errors)
    rain = hourly["R"].reindex(first["heure"]).to_numpy()
    wet = np.where(np.isnan(rain), np.nan, np.round(rain, 1) >= WET)
    for lead in sorted(other.loc[other["risque"].notna(), "echeance"].unique()):
        here = (first["echeance"] == lead).to_numpy()
        own, new = tables["v15"]["chance"].to_numpy()[here] - wet[here], other["risque"].to_numpy()[here] - wet[here]
        table = pd.DataFrame({"a": own ** 2, "b": new ** 2, "week": weeks[here]}).dropna().groupby("week")[["a", "b"]].sum().to_numpy()
        sums = table[np.random.default_rng(0).integers(0, len(table), (1000, len(table)))].sum(axis=1)
        result["risque"].append({"echeance": int(lead), "brier": [round(float(np.nanmean(v ** 2)), 4) for v in (own, new)], "gain": round(100 * (1 - table[:, 1].sum() / table[:, 0].sum()), 1),
                                 "fourchette": [round(float(v), 1) for v in np.percentile(100 * (1 - sums[:, 1] / sums[:, 0]), [2.5, 97.5])]})
    return result


def main():
    """Rejoue toutes les versions et écrit les résultats."""
    now = pd.Timestamp(datetime.now(ZoneInfo("Europe/Paris")).replace(tzinfo=None)).floor("h")
    hourly = fc.load_hourly()
    hourly = hourly[hourly.index < now]
    archived = archive(hourly)
    archived = archived[archived.groupby("emission")["heure"].transform("max") < "2027"].reset_index(drop=True)  # terminées en 2026
    issues = pd.DatetimeIndex(sorted(archived["emission"].unique()))
    tables = replay(hourly, issues)
    other = other_method(tables)
    if other is not None:
        tables["v121"] = other
    gap = float(np.abs(tables["v11"]["Temperature"] - archived["Temperature"]).mean())
    content = {"fait": now.strftime("%Y-%m-%d"), "debut": issues[0].strftime("%Y-%m-%d"), "fin": issues[-1].strftime("%Y-%m-%d"),
               "previsions": len(issues), "ecart_archive": round(gap, 4),
               "cas": {name: [[low, limit] for limit in lows] + [[high, limit] for limit in highs] for name, (low, lows, high, highs) in CASES.items()},
               "periodes": periods(tables, hourly)}
    if other is not None:
        content["v121"] = face_to_face(tables, hourly)
    (fc.OUT / "essai-v1-2.json").write_text(json.dumps(content, separators=(",", ":"), allow_nan=False))
    for column, entry in content["periodes"]["total"]["variables"].items():
        print(column, {version: (item["rmse"], item.get("gain"), item.get("fourchette")) for version, item in entry["versions"].items()}, entry["communes"])
    print(content["periodes"]["total"]["extremes"])
    print(content["periodes"]["total"]["occurrences"])


if __name__ == "__main__":
    main()
