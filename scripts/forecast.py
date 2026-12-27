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
HORIZON = 24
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
    "Rain": ("R", "log1p"),
}


def load_hourly():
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
    hour = 2 * np.pi * (index.hour.to_numpy() / 24)
    year = 2 * np.pi * (index.day_of_year.to_numpy() / 366)
    return np.column_stack([np.sin(hour), np.cos(hour), np.sin(year), np.cos(year)])


def ridge_fit(x, y):
    mean, scale = x.mean(axis=0), x.std(axis=0)
    scale[scale == 0] = 1
    z = (x - mean) / scale
    design = np.column_stack([np.ones(len(z)), z])
    penalty = RIDGE * np.eye(design.shape[1])
    penalty[0, 0] = 0
    weights = np.linalg.solve(design.T @ design + penalty, design.T @ y)
    return mean, scale, weights


def ridge_predict(model, x):
    mean, scale, weights = model
    return weights[0] + ((x - mean) / scale) @ weights[1:]


def forecast(hourly, features, issue):
    """Prévisions des HORIZON heures commençant à `issue` (dernière heure observée : issue - 1 h)."""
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
    for lead in range(1, HORIZON + 1):
        target_time = issue + pd.Timedelta(hours=lead - 1)
        x_all = np.column_stack([base.to_numpy(), calendar(base.index + pd.Timedelta(hours=lead))])
        x_now = np.column_stack([current.to_numpy(), calendar(pd.DatetimeIndex([target_time]))])
        row = {"emission": issue.strftime("%Y-%m-%d %H:%M"), "heure": target_time.strftime("%Y-%m-%d %H:%M"), "echeance": lead}
        for column, (key, transform) in VARIABLES.items():
            y_all = history[key].shift(-lead).reindex(base.index)
            if transform == "log1p":
                y_all = np.log1p(y_all.clip(lower=0))
            valid = ~(np.isnan(x_all).any(axis=1) | y_all.isna().to_numpy())
            model = ridge_fit(x_all[valid], y_all.to_numpy()[valid])
            value = float(ridge_predict(model, x_now)[0])
            if transform == "log1p":
                value = max(0.0, float(np.expm1(value)))
            if column == "Humidity":
                value = min(100.0, max(0.0, value))
            if column in ("WindStrength", "Rain"):
                value = max(0.0, value)
            row[column] = round(value, 1)
        rows.append(row)
    return pd.DataFrame(rows)


def forecast_path(issue):
    return OUT / f"{issue:%Y}" / f"{issue:%m}" / f"{issue:%Y-%m-%d}_{issue:%H}.csv"


def update_index_and_stats(hourly):
    files = sorted(OUT.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))
    (OUT / "index.json").write_text(json.dumps([str(p.relative_to(OUT)) for p in files], indent=1))
    frames = [pd.read_csv(p) for p in files]
    if not frames:
        return
    allf = pd.concat(frames, ignore_index=True)
    allf["emission"] = pd.to_datetime(allf["emission"])
    allf["heure"] = pd.to_datetime(allf["heure"])
    stats = {"updated": datetime.now(ZoneInfo("Europe/Paris")).strftime("%Y-%m-%d %H:%M"),
             "forecasts": len(files), "variables": {}}
    for column, (key, _) in VARIABLES.items():
        observed = hourly[key].reindex(allf["heure"]).to_numpy()
        persistence = hourly[key].reindex(allf["emission"] - pd.Timedelta(hours=1)).to_numpy()
        predicted = allf[column].to_numpy()
        ok = ~np.isnan(observed) & ~np.isnan(persistence)
        leads = []
        for lead in range(1, HORIZON + 1):
            sel = ok & (allf["echeance"].to_numpy() == lead)
            n = int(sel.sum())
            leads.append({
                "echeance": lead, "n": n,
                "mae": round(float(np.abs(predicted[sel] - observed[sel]).mean()), 2) if n else None,
                "biais": round(float((predicted[sel] - observed[sel]).mean()), 2) if n else None,
                "mae_persistance": round(float(np.abs(persistence[sel] - observed[sel]).mean()), 2) if n else None,
            })
        stats["variables"][column] = {"n": int(ok.sum()), "echeances": leads}
    (OUT / "stats.json").write_text(json.dumps(stats, indent=1))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--issue", help='Heure d\'émission "AAAA-MM-JJ HH" (heure de Paris), défaut : heure courante')
    parser.add_argument("--backfill-days", type=int, default=0,
                        help="génère aussi rétroactivement les émissions de 0 h, 6 h, 12 h, 18 h des N derniers jours")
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
        issues = [t for t in pd.date_range(start, issue, freq="6h") if t <= issue]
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
