"""Prévision heure par heure (24 h) par régression ridge sur l'historique de la station.

Chaque exécution :
  1. entraîne un modèle par variable et par échéance sur les observations antérieures à l'heure d'émission ;
  2. écrit data/previsions/AAAA/MM/AAAA-MM-JJ_HH.csv ;
  3. met à jour data/previsions/index.json et data/previsions/stats.json
     (erreurs des prévisions passées comparées aux observations et à la persistance).

Usage : python scripts/forecast.py [--issue "AAAA-MM-JJ HH"] [--backfill-days N]
L'heure d'émission par défaut est l'heure pleine courante (heure de Paris).
"""
import argparse
import json
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "previsions"
HORIZON = 24  # heures couvertes ; une émission à H h donne les heures H, H+1, …, H+24 (25 points)
POINTS = HORIZON + 1


def rain_total(values):
    """Cumul sur les 24 heures de H à H+23 (le point H+24 ouvre l'heure suivante)."""
    return float(np.sum(np.asarray(values, dtype=float)[:HORIZON]))
RIDGE = 10.0
DIRECTIONS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"]
LEGACY = {"Date": "heure", "Température": "Temperature", "Humidité": "Humidity", "Direction": "WindAngle",
          "Vent": "WindStrength", "Rafales": "GustStrength", "Pression": "Pressure", "Pluie 5min": "Rain"}
# colonne de sortie -> (colonne horaire, transformation de la cible)
VARIABLES = {
    "Temperature": ("T", None),
    "Humidity": ("H", None),
    "Pressure": ("P", None),
    "WindStrength": ("W", None),
    "GustStrength": ("G", None),
    "Rain": ("R", "log1p"),
}
# La direction est prévue via les composantes moyennes est (U) et nord (V) du vent, puis convertie en degrés
WIND_COMPONENTS = ("U", "V")
WIND_ANGLE = "WindAngle"
MIN_WIND_VECTOR = 2.0  # km/h : en dessous, la direction moyenne d'une heure n'est pas significative
SCORED = [*VARIABLES, WIND_ANGLE]


def load_hourly():
    """Lit tous les relevés de la station et les résume heure par heure : moyennes, rafale maximale et pluie totale.

    U et V sont les composantes du vent : une direction ne se moyenne pas directement (350° et 10° donnent 0°, pas 180°)."""
    frames = []
    for path in sorted(DATA.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv")):
        try:
            df = pd.read_csv(path).rename(columns=LEGACY)
        except (pd.errors.EmptyDataError, pd.errors.ParserError):
            continue
        if "heure" not in df.columns or df.empty:
            continue
        frames.append(df.reindex(columns=["heure", "Temperature", "Humidity", "Pressure", "WindStrength",
                                          "WindAngle", "GustStrength", "Rain"]))
    raw = pd.concat(frames, ignore_index=True)
    raw["time"] = pd.to_datetime(raw["heure"].astype(str).str.slice(0, 19), errors="coerce")
    raw = raw.dropna(subset=["time"])
    for col in ["Temperature", "Humidity", "Pressure", "WindStrength", "GustStrength", "Rain"]:
        raw[col] = pd.to_numeric(raw[col], errors="coerce")
    angle = raw["WindAngle"].map({d: i * np.pi / 8 for i, d in enumerate(DIRECTIONS)})
    raw["u"] = raw["WindStrength"] * np.sin(angle)
    raw["v"] = raw["WindStrength"] * np.cos(angle)
    raw["hour"] = raw["time"].dt.floor("h")
    grouped = raw.groupby("hour")
    hourly = pd.DataFrame({
        "T": grouped["Temperature"].mean(), "H": grouped["Humidity"].mean(), "P": grouped["Pressure"].mean(),
        "W": grouped["WindStrength"].mean(), "U": grouped["u"].mean(), "V": grouped["v"].mean(),
        "G": grouped["GustStrength"].max(), "R": grouped["Rain"].sum(min_count=1),
    })
    # Une heure est exploitable si elle contient assez de relevés
    hourly = hourly[grouped.size() >= 6]
    return hourly.reindex(pd.date_range(hourly.index.min(), hourly.index.max(), freq="h"))


def base_features(hourly):
    """Variables explicatives de la régression : dernières valeurs, valeurs passées, tendances de pression et pluie récente."""
    f = pd.DataFrame(index=hourly.index)
    for name in ["T", "H", "P", "W", "U", "V", "G"]:
        f[name] = hourly[name]
    for lag in (1, 3, 6, 24):
        f[f"T-{lag}"] = hourly["T"].shift(lag)
    f["dP3"] = hourly["P"] - hourly["P"].shift(3)
    f["dP6"] = hourly["P"] - hourly["P"].shift(6)
    f["dP24"] = hourly["P"] - hourly["P"].shift(24)
    f["Tmean24"] = hourly["T"].rolling(24, min_periods=18).mean()
    f["R"] = np.log1p(hourly["R"].fillna(0))
    f["R3"] = np.log1p(hourly["R"].fillna(0).rolling(3, min_periods=1).sum())
    f["R24"] = np.log1p(hourly["R"].fillna(0).rolling(24, min_periods=1).sum())
    return f


def calendar(index):
    """Heure et saison codées en sinus et cosinus : 23 h et 0 h restent ainsi voisines, comme décembre et janvier."""
    hour = 2 * np.pi * (index.hour.to_numpy() / 24)
    year = 2 * np.pi * (index.day_of_year.to_numpy() / 366)
    return np.column_stack([np.sin(hour), np.cos(hour), np.sin(year), np.cos(year)])


def ridge_fit(x, y):
    """Régression ridge : moindres carrés avec une pénalité qui évite des coefficients trop grands.

    Les variables sont d'abord centrées et réduites ; la constante n'est pas pénalisée."""
    mean, scale = x.mean(axis=0), x.std(axis=0)
    scale[scale == 0] = 1
    z = (x - mean) / scale
    design = np.column_stack([np.ones(len(z)), z])
    penalty = RIDGE * np.eye(design.shape[1])
    penalty[0, 0] = 0
    weights = np.linalg.solve(design.T @ design + penalty, design.T @ y)
    return mean, scale, weights


def ridge_predict(model, x):
    """Applique une régression entraînée à de nouvelles valeurs."""
    mean, scale, weights = model
    return weights[0] + ((x - mean) / scale) @ weights[1:]


def forecast(hourly, features, issue, points=POINTS):
    """Prévisions de `points` heures à partir de `issue` (dernière heure observée : issue - 1 h)."""
    last = issue - pd.Timedelta(hours=1)
    history = hourly.loc[:last]
    if last not in history.index or history.loc[last].isna().all():
        raise SystemExit(f"Pas d'observation pour l'heure précédant {issue}.")
    base = features.loc[:last]
    current = base.loc[[last]]
    if current.isna().any(axis=1).iloc[0]:
        # complète les rares trous par la dernière valeur connue
        current = base.ffill().loc[[last]]
    rows = []
    for lead in range(0, points):
        # émise à H h, la prévision va de H h à H+24 h ; la dernière heure observée est H-1 h
        step = lead + 1
        target_time = issue + pd.Timedelta(hours=lead)
        x_all = np.column_stack([base.to_numpy(), calendar(base.index + pd.Timedelta(hours=step))])
        x_now = np.column_stack([current.to_numpy(), calendar(pd.DatetimeIndex([target_time]))])
        row = {"emission": issue.strftime("%Y-%m-%d %H:%M"), "heure": target_time.strftime("%Y-%m-%d %H:%M"), "echeance": lead}
        for column, (key, transform) in VARIABLES.items():
            y_all = history[key].shift(-step).reindex(base.index)
            if transform == "log1p":
                y_all = np.log1p(y_all.clip(lower=0))
            valid = ~(np.isnan(x_all).any(axis=1) | y_all.isna().to_numpy())
            model = ridge_fit(x_all[valid], y_all.to_numpy()[valid])
            value = float(ridge_predict(model, x_now)[0])
            if transform == "log1p":
                value = max(0.0, float(np.expm1(value)))
            if column == "Humidity":
                value = min(100.0, max(0.0, value))
            if column in ("WindStrength", "GustStrength", "Rain"):
                value = max(0.0, value)
            row[column] = round(value, 1)
        row["GustStrength"] = max(row["GustStrength"], row["WindStrength"])
        components = []
        for key in WIND_COMPONENTS:
            y_all = history[key].shift(-step).reindex(base.index)
            valid = ~(np.isnan(x_all).any(axis=1) | y_all.isna().to_numpy())
            components.append(float(ridge_predict(ridge_fit(x_all[valid], y_all.to_numpy()[valid]), x_now)[0]))
        row[WIND_ANGLE] = int(round(np.degrees(np.arctan2(components[0], components[1])))) % 360
        rows.append(row)
    return pd.DataFrame(rows)


def departures(start, end):
    """Heures de départ prévues entre deux dates : 0, 6, 12 et 18 h."""
    return pd.DatetimeIndex([t for t in pd.date_range(start, end, freq="h") if t.hour % 6 == 0])


def forecast_path(issue):
    """Chemin du fichier d'une prévision."""
    return OUT / f"{issue:%Y}" / f"{issue:%m}" / f"{issue:%Y-%m-%d}_{issue:%H}.csv"


def wrap(diff):
    """Écart angulaire ramené dans [-180, 180[."""
    return (np.asarray(diff, dtype=float) + 180) % 360 - 180


def observed_angle(hourly, times):
    """Direction observée en degrés ; NaN si le vent est trop faible pour qu'elle ait un sens."""
    u = hourly["U"].reindex(times).to_numpy()
    v = hourly["V"].reindex(times).to_numpy()
    angle = np.degrees(np.arctan2(u, v)) % 360
    return np.where(np.hypot(u, v) >= MIN_WIND_VECTOR, angle, np.nan)


def series(allf, hourly, column):
    """(prévu, observé, persistance) alignés sur chaque ligne archivée, NaN si inconnu."""
    persistence_time = allf["emission"] - pd.Timedelta(hours=1)
    if column == WIND_ANGLE:
        pred = allf[column].to_numpy(dtype=float) if column in allf else np.full(len(allf), np.nan)
        return pred, observed_angle(hourly, allf["heure"]), observed_angle(hourly, persistence_time)
    key = VARIABLES[column][0]
    pred = allf[column].to_numpy(dtype=float) if column in allf else np.full(len(allf), np.nan)
    return pred, hourly[key].reindex(allf["heure"]).to_numpy(), hourly[key].reindex(persistence_time).to_numpy()


CORE_KEYS = ("T", "H", "P", "W", "G", "R")


def complete_forecasts(allf, hourly):
    """Prévisions terminées : les 24 heures sont passées et observées."""
    keep = []
    for emission, group in allf.groupby("emission"):
        if len(group) != POINTS:
            continue
        observed = hourly.reindex(group["heure"])[list(CORE_KEYS)]
        if not observed.isna().any().any():
            keep.append(emission)
    return allf[allf["emission"].isin(keep)].reset_index(drop=True)


RUNNING_MIN = 3  # heures observées pour qu'une prévision en cours entre dans les scores


def running_forecasts(allf, hourly, now):
    """Prévisions en cours à l'heure `now` : {émission: nombre d'heures déjà observées}. Leurs scores sont provisoires."""
    result = {}
    for emission, group in allf[allf["emission"] >= now - pd.Timedelta(hours=HORIZON)].groupby("emission"):
        observed = int(hourly.reindex(group["heure"])[list(CORE_KEYS)].notna().all(axis=1).sum())
        if len(group) == POINTS and observed >= RUNNING_MIN:
            result[emission] = observed
    return result


def write_matrices(allf, hourly):
    """Données des matrices de la page Scores : data/previsions/matrices/AAAA-MM.json (mois d'émission).

    « prevu » : par variable, une ligne de POINTS valeurs par émission ; « observe » : série horaire à partir de « debut »
    (une heure avant le mois, pour la persistance). Un fichier n'est réécrit que si son contenu change.
    """
    folder = OUT / "matrices"
    folder.mkdir(parents=True, exist_ok=True)
    now = pd.Timestamp(datetime.now(ZoneInfo("Europe/Paris")).replace(tzinfo=None)).floor("h")
    past = hourly[hourly.index < now]  # l'heure en cours est incomplète

    def clean(values, digits):
        """Arrondit les valeurs et remplace les trous par None."""
        return [None if np.isnan(v) else (int(round(v)) if digits == 0 else round(float(v), digits)) for v in values]

    months = []
    for month, group in allf.groupby(allf["emission"].dt.strftime("%Y-%m")):
        runs = [(e, g) for e, g in group.groupby("emission") if len(g) == POINTS]
        if not runs:
            continue
        start = pd.Timestamp(f"{month}-01") - pd.Timedelta(hours=1)
        hours = pd.date_range(start, runs[-1][0] + pd.Timedelta(hours=HORIZON), freq="h")
        digits = {column: 0 if column == WIND_ANGLE else 1 for column in SCORED}
        content = {
            "debut": start.strftime("%Y-%m-%d %H"),
            "emissions": [e.strftime("%Y-%m-%d %H") for e, _ in runs],
            "prevu": {c: [clean(g[c].to_numpy(dtype=float), digits[c]) for _, g in runs] for c in SCORED if c in allf},
            "observe": {c: clean(observed_angle(past, hours) if c == WIND_ANGLE else past[VARIABLES[c][0]].reindex(hours).to_numpy(),
                                 digits[c]) for c in SCORED},
        }
        text = json.dumps(content, separators=(",", ":"))
        path = folder / f"{month}.json"
        if not path.exists() or path.read_text() != text:
            path.write_text(text)
        months.append(month)
    (folder / "index.json").write_text(json.dumps(months))


def update_index_and_stats(hourly):
    """Met à jour tout ce qui dépend de l'archive : liste, matrices, scénarios, statistiques et scores."""
    files = sorted(OUT.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))
    (OUT / "index.json").write_text(json.dumps([str(p.relative_to(OUT)) for p in files], indent=1))
    frames = [pd.read_csv(p) for p in files]
    if not frames:
        return
    allf = pd.concat(frames, ignore_index=True)
    allf["emission"] = pd.to_datetime(allf["emission"])
    allf["heure"] = pd.to_datetime(allf["heure"])
    archived = len(files)
    write_matrices(allf, hourly)
    write_model_matrices(sorted(allf["emission"].unique()))
    finished = complete_forecasts(allf, hourly)
    write_margins(allf, finished, hourly)
    # Scores : prévisions terminées, et prévisions en cours pour leurs heures déjà passées (l'heure actuelle est incomplète)
    now = pd.Timestamp(datetime.now(ZoneInfo("Europe/Paris")).replace(tzinfo=None)).floor("h")
    everything, hourly = allf, hourly[hourly.index < now]
    allf = complete_forecasts(everything, hourly)
    running = running_forecasts(everything, hourly, now)
    current = everything[everything["emission"].isin(list(running))].reset_index(drop=True)
    stats = {"updated": datetime.now(ZoneInfo("Europe/Paris")).strftime("%Y-%m-%d %H:%M"),
             "forecasts": int(allf["emission"].nunique()), "archived": archived, "variables": lead_errors(allf, hourly)}
    (OUT / "stats.json").write_text(json.dumps(stats, indent=1))
    scores = compute_scores(allf, hourly)
    scores["archived"] = archived
    scores["en_cours"] = len(running)
    scores["detail"] += [{**entry, "heures": running[pd.Timestamp(entry["emission"])]} for entry in forecast_details(current, hourly)]
    (OUT / "scores.json").write_text(json.dumps(scores, indent=1))
    write_periods(pd.concat([allf, current], ignore_index=True), hourly, running)


MARGIN_DAYS = 60  # erreurs utilisées : prévisions terminées des 60 jours précédant l'émission
NEAR_HOURS = 6  # écart maximal entre les heures de départ : avec 4 départs par jour, 3 h n'en laisseraient qu'un
MARGIN_KEPT = 30  # jours d'archives pour lesquels une marge manquante est calculée
MARGIN_MIN = 60  # nombre minimal de prévisions pour donner une marge
MARGIN_LIMITS = {"Temperature": (None, None), "Humidity": (0, 100), "Pressure": (None, None),
                 "WindStrength": (0, None), "GustStrength": (0, None)}


SCENARIOS = 25  # autant que dans PE-AROME
SCENARIO_COLUMNS = ("Temperature", "Humidity", "Pressure", "WindStrength", "GustStrength", WIND_ANGLE)
SCENARIO_KEPT = 7  # jours d'archives complétés quand une variable est ajoutée


def pick_cases(sample):
    """25 prévisions passées, réparties de la plus froide à la plus chaude en moyenne. Elles servent de modèle à tous
    les scénarios : le scénario n suit la même prévision passée pour toutes les variables, qui restent cohérentes."""
    valid = np.flatnonzero(~np.isnan(sample).any(axis=1))
    if len(valid) < MARGIN_MIN:
        return None
    order = valid[np.argsort(sample[valid].mean(axis=1), kind="stable")]
    return order[((np.arange(SCENARIOS) + 0.5) * len(order) / SCENARIOS).astype(int)]


def scenarios(prediction, sample, cases):
    """25 scénarios autour d'une prévision, à partir des erreurs passées `sample` (prévisions × échéances).
    À chaque échéance, leurs écarts sont 25 quantiles réguliers de ces erreurs : ils ont donc la bonne dispersion.
    Ils sont ensuite rangés dans l'ordre des 25 vraies prévisions passées `cases` (« Schaake shuffle ») : chaque
    scénario évolue ainsi dans le temps comme une erreur réelle. Résultat : tableau échéances × scénarios."""
    if (~np.isnan(sample)).sum(axis=0).min() < MARGIN_MIN // 2:
        return None
    gaps = np.nanpercentile(sample, (np.arange(SCENARIOS) + 0.5) * 100 / SCENARIOS, axis=0)
    chosen = np.where(np.isnan(sample[cases]), np.nanmedian(sample, axis=0), sample[cases])
    ranks = np.argsort(np.argsort(chosen, axis=0, kind="stable"), axis=0)
    return (prediction + np.take_along_axis(gaps, ranks, axis=0)).T


def rain_scenarios(prediction, predicted, observed, emissions, order):
    """Pluie : la régression prévoit une pluie faible et continue, dont les erreurs ne font pas de bons scénarios.
    On prend donc la pluie réellement tombée lors des 25 journées passées où elle prévoyait le total le plus proche
    (une seule prévision par journée). `order` : pluie des 25 cas modèles, pour garder la cohérence avec les autres variables."""
    total = np.log1p(predicted[:, :HORIZON].sum(axis=1))
    distance = np.abs(total - np.log1p(prediction[:HORIZON].sum()))
    distance[np.isnan(observed).any(axis=1)] = np.inf
    days, chosen = set(), []
    for index in np.argsort(distance, kind="stable"):
        if not np.isfinite(distance[index]):
            break
        day = emissions[index].normalize()
        if day in days:
            continue
        days.add(day)
        chosen.append(index)
        if len(chosen) == SCENARIOS:
            break
    if len(chosen) < SCENARIOS:
        return None
    members = observed[chosen]
    members = members[np.argsort(members[:, :HORIZON].sum(axis=1), kind="stable")]
    return members[np.argsort(np.argsort(order, kind="stable"), kind="stable")].T


def all_scenarios(group, errors, used, rain, emissions, near, past_ok):
    """Scénarios de toutes les variables d'une prévision : { variable : [échéance][scénario] }."""
    cases = pick_cases(errors["Temperature"][used])
    if cases is None:
        return {}
    found = {}
    for column in SCENARIO_COLUMNS:
        members = scenarios(group[column].to_numpy(dtype=float)[:, None].T, errors[column][used], cases)
        if members is not None:
            found[column] = members
    order = np.nan_to_num(rain["observed"][used][cases][:, :HORIZON]).sum(axis=1)
    members = rain_scenarios(group["Rain"].to_numpy(dtype=float), rain["predicted"][past_ok & near], rain["observed"][past_ok & near],
                             emissions[past_ok & near], order)
    if members is not None:
        found["Rain"] = members
    for column, (low, high) in MARGIN_LIMITS.items():
        if column in found and (low is not None or high is not None):
            found[column] = np.clip(found[column], low, high)
    if "GustStrength" in found and "WindStrength" in found:
        found["GustStrength"] = np.maximum(found["GustStrength"], found["WindStrength"])
    if WIND_ANGLE in found:
        found[WIND_ANGLE] = found[WIND_ANGLE] % 360
    return found


def compact(column, members):
    """Arrondi : entiers quand une décimale n'apporte rien, pour des fichiers plus légers."""
    if column in (WIND_ANGLE, "Humidity", "GustStrength"):
        return (np.rint(members).astype(int) % (360 if column == WIND_ANGLE else 10 ** 6)).tolist()
    return members.round(1).tolist()


def write_margins(allf, finished, hourly):
    """Marge d'erreur de chaque prévision (data/previsions/marges/AAAA/MM/…json) : intervalle qui aurait contenu
    l'observation 8 fois sur 10 parmi les prévisions récentes de même échéance, émises à la même heure à 6 h près."""
    if finished.empty:
        return
    finished = finished.sort_values(["emission", "echeance"]).reset_index(drop=True)
    past = pd.DatetimeIndex(finished["emission"].to_numpy()[::POINTS])
    errors = {}
    for column in MARGIN_LIMITS:
        pred, obs, _ = series(finished, hourly, column)
        errors[column] = (obs - pred).reshape(-1, POINTS)
    pred, obs, _ = series(finished, hourly, WIND_ANGLE)
    errors[WIND_ANGLE] = wrap(obs - pred).reshape(-1, POINTS)
    pred, obs, _ = series(finished, hourly, "Rain")
    rain = {"predicted": pred.reshape(-1, POINTS), "observed": obs.reshape(-1, POINTS)}
    latest = allf["emission"].max()
    for emission, group in allf[allf["emission"] >= latest - pd.Timedelta(days=MARGIN_KEPT)].groupby("emission"):
        path = (OUT / "marges" / forecast_path(emission).relative_to(OUT)).with_suffix(".json")
        if len(group) != POINTS:
            continue
        if path.exists() and emission != latest:
            known = json.loads(path.read_text()).get("scenarios")
            if known is not None and ("Rain" in known or emission < latest - pd.Timedelta(days=SCENARIO_KEPT)):
                continue
        # seules comptent les prévisions déjà terminées au moment de l'émission
        gap = np.abs((past.hour.to_numpy() - emission.hour + 12) % 24 - 12)
        past_ok = past <= emission - pd.Timedelta(hours=POINTS)
        used = past_ok & (past >= emission - pd.Timedelta(days=MARGIN_DAYS)) & (gap <= NEAR_HOURS)
        if used.sum() < MARGIN_MIN:
            continue
        group = group.sort_values("echeance")
        content = {"previsions": int(used.sum()), "variables": {}, "scenarios": {}}
        content["scenarios"] = {column: compact(column, members)
                                for column, members in all_scenarios(group, errors, used, rain, past, gap <= NEAR_HOURS, past_ok).items()}
        for column, (low, high) in MARGIN_LIMITS.items():
            sample = errors[column][used]
            if (~np.isnan(sample)).sum(axis=0).min() < MARGIN_MIN:
                continue
            bounds = group[column].to_numpy(dtype=float) + np.nanpercentile(sample, [10, 90], axis=0)
            bounds = np.clip(bounds, low, high) if low is not None or high is not None else bounds
            if np.isfinite(bounds).all():
                content["variables"][column] = {"bas": bounds[0].round(1).tolist(), "haut": bounds[1].round(1).tolist()}
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(content, separators=(",", ":")))
    drop_old_scenarios(latest)


def drop_old_scenarios(latest):
    """Retire les scénarios des prévisions de plus de MARGIN_KEPT jours : environ 90 % du poids des fichiers.
    Les marges restent, et les scénarios peuvent être recalculés à partir des archives."""
    limit = forecast_path(latest - pd.Timedelta(days=MARGIN_KEPT)).stem
    for path in (OUT / "marges").glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.json"):
        if path.stem < limit:
            content = json.loads(path.read_text())
            if content.pop("scenarios", None):
                path.write_text(json.dumps(content, separators=(",", ":")))


def lead_errors(allf, hourly):
    """Erreur du modèle et de la persistance pour chaque variable et chaque échéance."""
    variables = {}
    for column in SCORED:
        predicted, observed, persistence = series(allf, hourly, column)
        ok = ~np.isnan(observed) & ~np.isnan(persistence) & ~np.isnan(predicted)
        diff = wrap if column == WIND_ANGLE else np.asarray
        leads = []
        for lead in range(0, POINTS):
            sel = ok & (allf["echeance"].to_numpy() == lead)
            n = int(sel.sum())
            leads.append({
                "echeance": lead, "n": n,
                "mae": round(float(np.abs(diff(predicted[sel] - observed[sel])).mean()), 4) if n else None,
                "biais": round(float(diff(predicted[sel] - observed[sel]).mean()), 2) if n else None,
                "mae_persistance": round(float(np.abs(diff(persistence[sel] - observed[sel])).mean()), 4) if n else None,
            })
        variables[column] = {"n": int(ok.sum()), "echeances": leads}
    return variables


def seasonal_design(times):
    """Cycle annuel (2 harmoniques), cycle journalier (3 harmoniques) et leur interaction au premier ordre."""
    year = 2 * np.pi * (times.dayofyear.to_numpy() + times.hour.to_numpy() / 24) / 365.25
    day = 2 * np.pi * times.hour.to_numpy() / 24
    annual = [f(k * year) for k in (1, 2) for f in (np.cos, np.sin)]
    diurnal = [f(k * day) for k in (1, 2, 3) for f in (np.cos, np.sin)]
    return np.column_stack([np.ones(len(times)), *annual, *diurnal, *(a * d for a in annual[:2] for d in diurnal)])


def add_references(allf, hourly):
    """Ajoute deux références plus exigeantes que la persistance, connues au moment de l'émission.

    veille_* : valeur observée à la même heure la veille (l'avant-veille pour l'échéance 24 h, pas encore observée) ;
    normale_* : valeur habituelle à cette date et à cette heure, ajustée sur les années antérieures à l'émission.
    """
    allf = allf.copy()
    delay = pd.to_timedelta(np.where(allf["echeance"] >= HORIZON, 48, 24), unit="h")
    previous = pd.DatetimeIndex(allf["heure"] - delay)
    targets = pd.DatetimeIndex(allf["heure"])
    years = allf["emission"].dt.year.to_numpy()

    def seasonal(key):
        """Valeur normale pour la date et l'heure, calculée sur les années précédentes seulement."""
        result = np.full(len(allf), np.nan)
        for year in np.unique(years):
            past = hourly.loc[hourly.index < pd.Timestamp(year=int(year), month=1, day=1), key].dropna()
            if len(past) < 24 * 300:  # moins d'un an d'observations : pas de normale
                continue
            weights = np.linalg.lstsq(seasonal_design(past.index), past.to_numpy(), rcond=None)[0]
            rows = years == year
            result[rows] = seasonal_design(targets[rows]) @ weights
        return result

    for column, (key, _) in VARIABLES.items():
        allf[f"veille_{column}"] = hourly[key].reindex(previous).to_numpy()
        normal = seasonal(key)
        if column == "Humidity":
            normal = np.clip(normal, 0, 100)
        elif column in ("WindStrength", "GustStrength", "Rain"):
            normal = np.maximum(normal, 0)
        allf[f"normale_{column}"] = normal
    allf[f"veille_{WIND_ANGLE}"] = observed_angle(hourly, previous)
    allf[f"normale_{WIND_ANGLE}"] = np.degrees(np.arctan2(seasonal("U"), seasonal("V"))) % 360
    return allf


def diagnostics(allf, hourly):
    """Références, erreur selon l'heure de la journée et le réseau (heure d'émission), part de l'erreur due à un biais régulier."""
    result = {"references": {}, "heures": {}, "reseaux": {}, "biais_regulier": {}}
    issue_hours = allf["emission"].dt.hour.to_numpy()
    hours = allf["heure"].dt.hour.to_numpy()
    months = allf["emission"].dt.year.to_numpy() * 100 + allf["emission"].dt.month.to_numpy()
    for column in SCORED:
        pred, obs, pers = series(allf, hourly, column)
        circular = column == WIND_ANGLE
        diff = wrap if circular else np.asarray
        sources = {"modele": pred, "persistance": pers, "veille": allf[f"veille_{column}"].to_numpy(dtype=float),
                   "normale": allf[f"normale_{column}"].to_numpy(dtype=float)}
        sources = {name: v for name, v in sources.items() if not np.isnan(v).all()}
        ok = ~np.isnan(obs) & np.all([~np.isnan(v) for v in sources.values()], axis=0)
        if ok.sum() >= 3:
            result["references"][column] = {"n": int(ok.sum()), **{name: round(float(np.sqrt((diff(v[ok] - obs[ok]) ** 2).mean())), 3)
                                                                    for name, v in sources.items()}}
        runs = []
        for hour in np.unique(issue_hours):
            sel = ok & (issue_hours == hour)
            if sel.sum() >= POINTS:
                runs.append({"reseau": f"{hour:02d}", "n": int(allf.loc[sel, "emission"].nunique()),
                             "biais": round(float(diff(pred[sel] - obs[sel]).mean()), 3),
                             **{name: round(float(np.sqrt((diff(v[sel] - obs[sel]) ** 2).mean())), 3) for name, v in sources.items()}})
        result["reseaux"][column] = runs
        ok = ~np.isnan(obs) & ~np.isnan(pred)
        error = np.asarray(diff(pred[ok] - obs[ok]), dtype=float)
        if len(error) < 24:
            continue
        frame = pd.DataFrame({"e": error, "h": hours[ok], "m": months[ok]})
        by_hour = frame.groupby("h")["e"].agg(biais="mean", rmse=lambda e: np.sqrt((e ** 2).mean())).reindex(range(24))
        result["heures"][column] = {name: [None if np.isnan(v) else round(float(v), 3) for v in by_hour[name]] for name in ("biais", "rmse")}
        # biais régulier : erreur moyenne à chaque heure de la journée, mois par mois
        regular = frame.groupby(["m", "h"])["e"].transform("mean").to_numpy()
        total, rest = float((error ** 2).mean()), float(((error - regular) ** 2).mean())
        result["biais_regulier"][column] = {"rmse": round(np.sqrt(total), 3), "sans_biais": round(np.sqrt(rest), 3),
                                            "part": round(1 - rest / total, 3) if total else 0}
    return result


NWP = ("arome", "arpege")  # modèles de Météo-France téléchargés par scripts/modeles.py


def load_nwp(emissions):
    """Prévisions AROME et ARPEGE des émissions demandées : {modèle: tableau (emission, echeance, variables)}."""
    result = {}
    for name in NWP:
        paths = [DATA / "modeles" / name / forecast_path(pd.Timestamp(e)).relative_to(OUT) for e in emissions]
        frames = [pd.read_csv(path) for path in paths if path.exists()]
        frames = [frame for frame in frames if len(frame) == POINTS]
        if frames:
            table = pd.concat(frames, ignore_index=True)
            table["emission"] = pd.to_datetime(table["emission"])
            result[name] = table
    return result


def compare_models(allf, nwp, hourly, running=()):
    """Notre modèle, AROME, ARPEGE et la persistance sur exactement les mêmes prévisions et les mêmes heures."""
    if len(nwp) < len(NWP):
        return None
    common = set(allf["emission"]).intersection(*(set(table["emission"]) for table in nwp.values()))
    if not common:
        return None
    base = allf[allf["emission"].isin(common)].sort_values(["emission", "echeance"]).reset_index(drop=True)
    others = {name: base[["emission", "echeance"]].merge(table, on=["emission", "echeance"], how="left") for name, table in nwp.items()}
    leads = base["echeance"].to_numpy()
    result = {"forecasts": len(common), "en_cours": sum(e in running for e in common), "debut": min(common).strftime("%Y-%m-%d"), "fin": max(common).strftime("%Y-%m-%d"),
              "horaire": {}, "echeances": {}, "heures": {}, "evenements": {}, "journalier": {}}
    hours = base["heure"].dt.hour.to_numpy()
    events = {"Rain": ("pluie", RAIN_THRESHOLDS), "GustStrength": ("rafales", GUST_THRESHOLDS)}
    values = {}
    for column in SCORED:
        pred, obs, pers = series(base, hourly, column)
        sources = {"modele": pred, **{name: table[column].to_numpy(dtype=float) for name, table in others.items()}, "persistance": pers}
        values[column] = (sources, obs)
        circular = column == WIND_ANGLE
        ok = ~np.isnan(obs) & np.all([~np.isnan(v) for v in sources.values()], axis=0)
        groups = []
        for label, low, high in LEAD_GROUPS:
            sel = ok & (leads >= low) & (leads <= high)
            if sel.sum() < 3:
                continue
            scores = {name: error_scores(v[sel], obs[sel], circular) for name, v in sources.items()}
            groups.append({"groupe": label, "n": int(sel.sum()),
                           **{name: {k: v for k, v in item.items() if k != "n"} for name, item in scores.items()}})
            if column in events and (low, high) == (0, HORIZON):
                kind, thresholds = events[column]
                result["evenements"][kind] = {str(t): {name: contingency(v[sel] >= t, obs[sel] >= t) for name, v in sources.items()}
                                              for t in thresholds}
        result["horaire"][column] = groups
        diff = wrap if circular else np.asarray
        result["heures"][column] = {name: [round(float(diff(v[at] - obs[at]).mean()), 3) if at.any() else None
                                           for at in (ok & (hours == hour) for hour in range(24))] for name, v in sources.items()}
        result["echeances"][column] = {name: [round(float(np.abs(diff(v[ok & (leads == lead)] - obs[ok & (leads == lead)])).mean()), 4)
                                              if (ok & (leads == lead)).any() else None for lead in range(POINTS)]
                                       for name, v in sources.items()}
    # Extrêmes et cumul sur 24 h ; pour la persistance, les 24 h précédant l'émission
    starts = base["emission"].to_numpy()[::POINTS]
    before = [pd.date_range(start - np.timedelta64(24, "h"), periods=24, freq="h") for start in starts]
    for name, (column, key, fn) in {"tmin": ("Temperature", "T", np.min), "tmax": ("Temperature", "T", np.max),
                                    "pluie": ("Rain", "R", rain_total), "rafale_max": ("GustStrength", "G", np.max)}.items():
        sources, obs = values[column]
        rows = {source: np.array([fn(row) for row in v.reshape(-1, POINTS)]) for source, v in sources.items() if source != "persistance"}
        rows["persistance"] = np.array([fn(hourly[key].reindex(hours).to_numpy()) for hours in before])
        truth = np.array([fn(row) for row in obs.reshape(-1, POINTS)])
        ok = ~np.isnan(truth) & np.all([~np.isnan(v) for v in rows.values()], axis=0)
        if ok.sum() >= 3:
            result["journalier"][name] = {source: error_scores(v[ok], truth[ok]) for source, v in rows.items()}
    return result


def write_model_matrices(emissions):
    """Prévisions AROME et ARPEGE pour les matrices : data/previsions/matrices/<modèle>/AAAA-MM.json."""
    for name, table in load_nwp(emissions).items():
        write_source_matrices(name, table)


def write_source_matrices(name, table):
    """Un fichier par mois d'émission, et la liste des mois : data/previsions/matrices/<name>/."""
    folder = OUT / "matrices" / name
    folder.mkdir(parents=True, exist_ok=True)
    for month, group in table.groupby(table["emission"].dt.strftime("%Y-%m")):
        runs = [(e, g) for e, g in group.groupby("emission") if len(g) == POINTS]
        if not runs:
            continue
        text = json.dumps({"emissions": [e.strftime("%Y-%m-%d %H") for e, _ in runs],
                           "prevu": {c: [[None if np.isnan(v) else int(v) if c == WIND_ANGLE else round(float(v), 1) for v in g[c]] for _, g in runs] for c in SCORED}},
                          separators=(",", ":"))
        path = folder / f"{month}.json"
        if not path.exists() or path.read_text() != text:
            path.write_text(text)
    (folder / "index.json").write_text(json.dumps(sorted(path.stem for path in folder.glob("[0-9]*.json"))))


def write_chain_matrices(name, folder, replay=None):
    """Prévisions d'une chaîne en double, pour la page Jour par jour. `replay` : son rejeu de 2026, rangé une seule fois."""
    frames = [pd.read_csv(path) for path in sorted(folder.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))]
    if replay is not None and replay.exists() and not (OUT / "matrices" / name / "2026-12.json").exists():
        frames.append(pd.read_csv(replay))
    if frames:
        table = pd.concat([frame[["emission", "echeance", *SCORED]] for frame in frames], ignore_index=True)
        table["emission"] = pd.to_datetime(table["emission"])
        write_source_matrices(name, table[table["emission"].dt.hour % 6 == 0].sort_values(["emission", "echeance"]))


def season_name(moment):
    """Saison météorologique ; l'hiver porte l'année de son mois de décembre (2026-hiver : décembre 2026 à février 2027)."""
    names = {12: "hiver", 1: "hiver", 2: "hiver", 3: "printemps", 4: "printemps", 5: "printemps",
             6: "ete", 7: "ete", 8: "ete", 9: "automne", 10: "automne", 11: "automne"}
    return f"{moment.year - (moment.month < 3)}-{names[moment.month]}"


def period_summary(content):
    """Résumé d'une période : [RMSE du modèle, RMSE de la persistance] par variable, de 0 à 24 h."""
    summary = {"previsions": content["forecasts"], "en_cours": content["en_cours"], "horaire": {}}
    for column, groups in content["horaire"].items():
        for group in groups:
            if group["groupe"] == "0–24 h":
                summary["horaire"][column] = [group["modele"]["rmse"], group["persistance"]["rmse"]]
    if content.get("comparaison"):  # AROME et ARPEGE, sur les prévisions où ils sont disponibles
        summary["communes"] = content["comparaison"]["forecasts"]
        summary["modeles"] = {column: [group[name]["rmse"] for name in NWP] for column, groups in content["comparaison"]["horaire"].items()
                              for group in groups if group["groupe"] == "0–24 h"}
    return summary


def write_periods(allf, hourly, running=()):
    """Scores par période d'émission (prévisions terminées, et en cours pour leurs heures observées), dans data/previsions/periodes/ :
    total.json, AAAA.json, AAAA-saison.json et AAAA-MM.json, plus synthese.json pour les comparer."""
    folder = OUT / "periodes"
    folder.mkdir(parents=True, exist_ok=True)
    years, months = allf["emission"].dt.strftime("%Y"), allf["emission"].dt.strftime("%Y-%m")
    seasons = allf["emission"].map(season_name)
    summaries = {}
    nwp = load_nwp(sorted(allf["emission"].unique()))
    allf = add_references(allf, hourly)
    periods = [("total", allf)] + [(name, group) for keys in (years, seasons, months) for name, group in allf.groupby(keys)]
    for name, group in periods:
        group = group.reset_index(drop=True)
        content = compute_scores(group, hourly, details=False)
        content["en_cours"] = int(sum(e in running for e in group["emission"].unique()))
        content["variables"] = lead_errors(group, hourly)
        content["comparaison"] = compare_models(group, nwp, hourly, running)
        content["diagnostic"] = diagnostics(group, hourly)
        summaries[name] = period_summary(content)
        text = json.dumps(content, separators=(",", ":"))
        path = folder / f"{name}.json"
        if not path.exists() or path.read_text() != text:  # un fichier n'est réécrit que si son contenu change
            path.write_text(text)
    (folder / "index.json").write_text(json.dumps([name for name, _ in periods]))
    (folder / "synthese.json").write_text(json.dumps(summaries, separators=(",", ":")))


LEAD_GROUPS = [("0–6 h", 0, 6), ("7–12 h", 7, 12), ("13–24 h", 13, 24), ("0–24 h", 0, 24)]
RAIN_THRESHOLDS = (0.1, 1.0)
DETAIL_MAX = 120  # émissions détaillées dans scores.json (30 jours)
GUST_THRESHOLDS = (20.0, 30.0)  # km/h


def circular_correlation(pred, obs):
    """Corrélation adaptée à des directions, où 359° et 1° sont voisins."""
    a, b = np.radians(pred), np.radians(obs)
    a0 = np.arctan2(np.sin(a).mean(), np.cos(a).mean())
    b0 = np.arctan2(np.sin(b).mean(), np.cos(b).mean())
    sa, sb = np.sin(a - a0), np.sin(b - b0)
    denominator = np.sqrt((sa ** 2).sum() * (sb ** 2).sum())
    return round(float((sa * sb).sum() / denominator), 3) if denominator > 0 else None


def error_scores(pred, obs, circular=False):
    """Biais, RMSE, MAE, corrélation (circulaire pour une direction) ; pour une direction, part des écarts <= 45°."""
    err = wrap(pred - obs) if circular else pred - obs
    n = len(err)
    corr = None
    if circular:
        corr = circular_correlation(pred, obs) if n > 2 else None
    elif n > 2 and pred.std() > 0 and obs.std() > 0:
        corr = round(float(np.corrcoef(pred, obs)[0, 1]), 3)
    scores = {"n": n, "biais": round(float(err.mean()), 3), "rmse": round(float(np.sqrt((err ** 2).mean())), 3),
              "mae": round(float(np.abs(err).mean()), 3), "correlation": corr}
    if circular:
        scores["bonne_direction"] = round(float((np.abs(err) <= 45).mean()), 3)
    return scores


def contingency(pred_event, obs_event):
    """Compte les événements détectés, manqués, les fausses alertes et les rejets corrects."""
    return {"hits": int((pred_event & obs_event).sum()), "misses": int((~pred_event & obs_event).sum()),
            "false_alarms": int((pred_event & ~obs_event).sum()), "correct_negatives": int((~pred_event & ~obs_event).sum())}


def forecast_details(allf, hourly):
    """Une ligne par prévision : erreurs de chaque variable (RMSE modèle / persistance) et extrêmes 24 h si tout est observé."""
    details = []
    for emission, group in allf.groupby("emission"):
        sub = allf.loc[group.index]
        entry = {"emission": emission.strftime("%Y-%m-%d %H:%M"), "variables": {}}
        for column in SCORED:
            pred, obs, pers = series(sub, hourly, column)
            ok = ~np.isnan(obs) & ~np.isnan(pred)
            if ok.sum() < 3:
                continue
            circular = column == WIND_ANGLE
            model = error_scores(pred[ok], obs[ok], circular)
            ok_p = ok & ~np.isnan(pers)
            base = error_scores(pers[ok_p], obs[ok_p], circular) if ok_p.sum() >= 3 else None
            entry["variables"][column] = {"biais": model["biais"], "rmse": model["rmse"],
                                          "rmse_persistance": base["rmse"] if base else None}
        times = group["heure"]
        for name, (column, key, fn) in {"tmin": ("Temperature", "T", np.min), "tmax": ("Temperature", "T", np.max),
                                        "pluie": ("Rain", "R", rain_total), "rafale_max": ("GustStrength", "G", np.max)}.items():
            if column in group and not group[column].isna().any() and not hourly[key].reindex(times).isna().any():
                entry[name] = [round(float(fn(group[column])), 1), round(float(fn(hourly[key].reindex(times))), 1)]
        details.append(entry)
    return details


def compute_scores(allf, hourly, details=True):
    """Scores des prévisions archivées : horaires par groupe d'échéances, et sur 24 h (Tmin, Tmax, pluie)."""
    scores = {"forecasts": int(allf["emission"].nunique()), "horaire": {}, "pluie": {}, "journalier": {}}
    leads = allf["echeance"].to_numpy()
    events = {"Rain": ("pluie", RAIN_THRESHOLDS), "GustStrength": ("rafales", GUST_THRESHOLDS)}
    scores["rafales"] = {}
    if details:
        scores["updated"] = datetime.now(ZoneInfo("Europe/Paris")).strftime("%Y-%m-%d %H:%M")
        # Le détail est limité aux émissions récentes (fichier léger) ; « terminees » liste toutes les émissions terminées
        emissions = sorted(allf["emission"].unique())
        scores["terminees"] = [pd.Timestamp(e).strftime("%Y-%m-%d %H") for e in emissions]
        scores["detail"] = forecast_details(allf[allf["emission"].isin(emissions[-DETAIL_MAX:])].reset_index(drop=True), hourly)
    for column in SCORED:
        pred, obs, pers = series(allf, hourly, column)
        circular = column == WIND_ANGLE
        ok = ~np.isnan(obs) & ~np.isnan(pers) & ~np.isnan(pred)
        groups = []
        for label, lo, hi in LEAD_GROUPS:
            sel = ok & (leads >= lo) & (leads <= hi)
            if sel.sum() < 3:
                continue
            model = error_scores(pred[sel], obs[sel], circular)
            base = error_scores(pers[sel], obs[sel], circular)
            groups.append({"groupe": label, "modele": model, "persistance": base,
                           "skill": round(1 - model["rmse"] / base["rmse"], 3) if base["rmse"] else None})
            if column in events:
                name, thresholds = events[column]
                for threshold in thresholds:
                    scores[name].setdefault(str(threshold), []).append({
                        "groupe": label,
                        "modele": contingency(pred[sel] >= threshold, obs[sel] >= threshold),
                        "persistance": contingency(pers[sel] >= threshold, obs[sel] >= threshold)})
        scores["horaire"][column] = groups

    # Bilan sur 24 h : prévisions dont les 24 heures sont observées (chaque grandeur est jugée sur ses propres données)
    summaries = {"tmin": ("Temperature", "T", np.min), "tmax": ("Temperature", "T", np.max),
                 "pluie": ("Rain", "R", rain_total), "rafale_max": ("GustStrength", "G", np.max)}
    rows = {name: ([], [], []) for name in summaries}
    for emission, group in allf.groupby("emission"):
        if len(group) != POINTS:
            continue
        before = pd.date_range(emission - pd.Timedelta(hours=24), periods=24, freq="h")
        for name, (column, key, fn) in summaries.items():
            if column not in group:
                continue
            pred = group[column].to_numpy(dtype=float)
            obs = hourly[key].reindex(group["heure"]).to_numpy()
            prev = hourly[key].reindex(before).to_numpy()
            if np.isnan(pred).any() or np.isnan(obs).any() or np.isnan(prev).any():
                continue
            rows[name][0].append(fn(pred))
            rows[name][1].append(fn(obs))
            rows[name][2].append(fn(prev))
    for name, (pred, obs, pers) in rows.items():
        if len(pred) < 3:
            continue
        pred, obs, pers = map(np.array, (pred, obs, pers))
        entry = {"modele": error_scores(pred, obs), "persistance": error_scores(pers, obs)}
        entry["skill"] = round(1 - entry["modele"]["rmse"] / entry["persistance"]["rmse"], 3) if entry["persistance"]["rmse"] else None
        if name == "pluie":
            entry["detection_1mm"] = {"modele": contingency(pred >= 1, obs >= 1), "persistance": contingency(pers >= 1, obs >= 1)}
        scores["journalier"][name] = entry
    return scores


def main():
    """Fait la prévision de l'heure demandée (et des jours passés si besoin), puis met à jour l'archive et les scores."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--issue", help='Heure d\'émission "AAAA-MM-JJ HH" (heure de Paris), défaut : heure courante')
    parser.add_argument("--backfill-days", type=int, default=0,
                        help="génère aussi rétroactivement les émissions des N derniers jours")
    args = parser.parse_args()
    if args.issue:
        issue = pd.Timestamp(datetime.strptime(args.issue, "%Y-%m-%d %H"))
    else:
        issue = pd.Timestamp(datetime.now(ZoneInfo("Europe/Paris")).replace(tzinfo=None)).floor("h")

    hourly = load_hourly()
    features = base_features(hourly)
    issues = [issue]
    if args.backfill_days:
        start = (issue - pd.Timedelta(days=args.backfill_days)).normalize()
        issues = list(departures(start, issue))
    for when in issues:
        if forecast_path(when).exists() and when != issue:
            continue
        result = forecast(hourly, features, when)
        path = forecast_path(when)
        path.parent.mkdir(parents=True, exist_ok=True)
        result.to_csv(path, index=False)
        print(f"Prévision écrite : {path.relative_to(ROOT)}")
    update_index_and_stats(hourly)


if __name__ == "__main__":
    main()
