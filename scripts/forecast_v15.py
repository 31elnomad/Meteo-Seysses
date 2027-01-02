"""Prévision V1.1.6, en parallèle de la V1.1.1, et comparaison des deux sur janvier 2027.

La V1.1.6 est décrite dans scripts/essai_v12.py : soleil, saison, une régression par réseau, et pluie en deux étapes.
Chaque exécution :
  1. calcule la V1.1.6 de toutes les émissions de la V1.1.1 depuis le 01/01/2027 à 0 h qui ne l'ont pas encore ;
     comme la V1.1.1, elle n'utilise que les relevés antérieurs à l'heure d'émission ;
  2. écrit data/previsions/v1-5/AAAA/MM/AAAA-MM-JJ_HH.csv (mêmes colonnes que la V1.1.1, plus la probabilité de pluie) ;
  3. met à jour data/previsions/comparaison-2027-01.json, affiché par pages/comparaison.html.
La V1.1.1 n'est pas modifiée.
Lancer : python scripts/forecast_v15.py
"""
import json
import os
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from zoneinfo import ZoneInfo

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")  # une échéance par processus : pas de calcul parallèle en plus

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

import essai_v12 as essai  # noqa: E402
import forecast as fc  # noqa: E402

FOLDER = fc.OUT / "v1-5"
START, END = pd.Timestamp("2027-01-01 00:00"), pd.Timestamp("2027-01-31 21:00")  # émissions comparées
CHAINS = {"v15": fc.OUT / "v1-5", "v121": fc.OUT / "v1-2-1", "v131": fc.OUT / "v1-3-1", "v133": fc.OUT / "v1-3-3"}  # les chaînes en double : V1.1.6, V1.2.2, V1.3.1 et V1.3.3
# Duels des chaînes calculées ailleurs : chacune face à l'oper, puis aux chaînes qui la précèdent
DUELS = [("v121", "v11"), ("v121", "v15"), ("v131", "v11"), ("v131", "v15"), ("v131", "v121"), ("v133", "v11"), ("v133", "v15"), ("v133", "v121"), ("v133", "v131")]
RESULT = fc.OUT / "comparaison-2027-01.json"
LATE = pd.Timedelta(hours=2)  # calculée plus tard que cela après l'émission : prévision reconstituée
MIN_DAYS = 7  # jours nécessaires avant de donner une fourchette


def now_paris():
    """Heure actuelle à Paris."""
    return pd.Timestamp(datetime.now(ZoneInfo("Europe/Paris")).replace(tzinfo=None))


def path_of(issue):
    """Fichier de la V1.1.6 pour une émission."""
    return FOLDER / fc.forecast_path(issue).relative_to(fc.OUT)


def own_chance(issue):
    """Probabilité de pluie de la V1.1.1 (%) : part de ses 25 scénarios avec au moins 0,1 mm ; None s'ils ne sont plus gardés."""
    path = fc.OUT / "marges" / fc.forecast_path(issue).relative_to(fc.OUT).with_suffix(".json")
    hours = json.loads(path.read_text()).get("scenarios", {}).get("Rain") if path.exists() else None
    return [round(100 * float(np.mean(np.array(members) >= essai.WET - 1e-9))) for members in hours] if hours and len(hours) == fc.POINTS else None


def forecast(hourly, issue, pool=None):
    """Prévision V1.1.6 d'une émission : un tableau comme celui de la V1.1.1, avec RainChance (%)."""
    past = hourly[hourly.index < issue]
    if past.empty or past.index[-1] != issue - essai.HOUR or past.iloc[-1].isna().all():
        return None  # pas de relevé juste avant l'émission, comme pour la V1.1.1
    features = fc.base_features(past)
    jobs = [(past, features, pd.DatetimeIndex([issue]), lead, ("v14",)) for lead in range(fc.POINTS)]
    table = pd.concat([part["v15"] for part in (pool.map if pool else map)(essai.run_lead, jobs)], ignore_index=True)
    table["RainChance"] = (100 * table.pop("chance")).round().astype(int)
    table[fc.WIND_ANGLE] = table[fc.WIND_ANGLE].astype(int)
    for column in ("emission", "heure"):
        table[column] = table[column].dt.strftime("%Y-%m-%d %H:%M")
    return table


def scores(error):
    """RMSE, erreur moyenne et biais d'une série d'erreurs, sans les trous."""
    error = error[~np.isnan(error)]
    return [round(float(v), 4) for v in (np.sqrt((error ** 2).mean()), np.abs(error).mean(), error.mean())] if len(error) else None


def compare(tables, hourly, now):
    """Scores de la V1.1.1, des chaînes en double et des modèles sur les heures déjà observées ; tables : {source: toutes les prévisions}."""
    first = tables["v11"]
    hours, leads = first["heure"], first["echeance"].to_numpy()
    days = [d.strftime("%Y-%m-%d") for d in pd.date_range(START.normalize(), min(now.normalize(), (END + pd.Timedelta(days=1)).normalize()))]
    target = hours.dt.strftime("%Y-%m-%d").to_numpy()
    blocks = ((first["emission"] - START).dt.days // 3).to_numpy()
    enough = first["emission"].dt.normalize().nunique() >= MIN_DAYS
    result = {"jours": days, "variables": {}}
    for column in fc.SCORED:
        errors = {}
        for source, table in tables.items():
            predicted, observed, _ = fc.series(table, hourly, column)
            errors[source] = np.asarray(fc.wrap(predicted - observed) if column == fc.WIND_ANGLE else predicted - observed, dtype=float)
        ours = {source: errors[source] for source in ("v11", *CHAINS) if source in errors}
        entry = {"n": int((~np.isnan(ours["v11"])).sum()), "scores": {source: scores(error) for source, error in ours.items()},
                 "echeances": {source: [essai.rmse(error[leads == lead]) for lead in range(fc.POINTS)] for source, error in ours.items()},
                 "jours": {source: [essai.rmse(error[target == day]) for day in days] for source, error in ours.items()}}
        if entry["n"] and entry["scores"]["v11"][0] > 0:
            entry["gain"] = round(100 * (1 - entry["scores"]["v15"][0] / entry["scores"]["v11"][0]), 1)
            if enough:
                entry["fourchette"] = essai.spread(ours["v11"], ours["v15"], blocks)
        for chain, reference in DUELS:  # sur les heures que les deux prévisions couvrent
            if chain not in ours or reference not in ours:
                continue
            both, name = ~np.isnan(ours[chain]) & ~np.isnan(ours[reference]), chain if reference == "v11" else f"{chain}_{reference}"
            if both.any() and np.abs(ours[reference][both]).max() > 0:
                entry[f"gain_{name}"] = round(100 * (1 - essai.rmse(ours[chain][both]) / essai.rmse(ours[reference][both])), 1)
                if enough:
                    entry[f"fourchette_{name}"] = essai.spread(ours[reference][both], ours[chain][both], blocks[both])
        common = np.all([~np.isnan(error) for error in errors.values()], axis=0)
        if {"arome", "arpege"} <= set(errors) and common.any():
            entry["communes"] = {"n": int(common.sum()), **{source: essai.rmse(error[common]) for source, error in errors.items()}}
        result["variables"][column] = entry
    result["pluie"] = rain(tables, hourly)
    return result


def rain(tables, hourly):
    """Pluie oui ou non, et qualité des probabilités (score de Brier : 0 est parfait), sur les heures déjà observées."""
    observed = np.round(hourly["R"].reindex(tables["v11"]["heure"]).to_numpy(dtype=float), 1)
    seen = ~np.isnan(observed)
    if not seen.any():
        return None
    wet = observed[seen] >= essai.WET
    result = {"heures": int(seen.sum()), "observe": [round(100 * float((observed[seen] >= limit).mean()), 1) for limit in (0.1, 0.5, 1)], "sources": {}}
    for source, table in tables.items():
        predicted = table["Rain"].to_numpy(dtype=float)[seen]
        known = ~np.isnan(predicted)
        if not known.any():
            continue
        result["sources"][source] = {"n": int(known.sum()), "frequence": [round(100 * float((np.round(predicted[known], 1) >= limit).mean()), 1) for limit in (0.1, 0.5, 1)],
                                     "detection": essai.detection(predicted[known], observed[seen][known])}
    chances = {"v11": tables["v15"]["RainChanceV11"].to_numpy(dtype=float)[seen], **{source: tables[source]["RainChance"].to_numpy(dtype=float)[seen] for source in CHAINS if source in tables}}
    both = np.all([~np.isnan(chance) for chance in chances.values()], axis=0)
    if both.any():
        result["brier"] = {"n": int(both.sum()), **{source: round(float(((chance[both] / 100 - wet[both]) ** 2).mean()), 4) for source, chance in chances.items()},
                           "annonce": {source: round(float(chance[both].mean()), 1) for source, chance in chances.items()}, "observe": round(100 * float(wet[both].mean()), 1)}
    return result


def extremes(tables, hourly, finished):
    """Minimum, maximum et pluie sur 24 h, pour les prévisions terminées : [RMSE, erreur moyenne, biais]."""
    if not finished:
        return None
    chosen = tables["v11"]["emission"].isin(finished).to_numpy()
    shape = (-1, fc.POINTS)
    hours = tables["v11"].loc[chosen, "heure"]
    temperature, water = (hourly[key].reindex(hours).to_numpy().reshape(shape) for key in ("T", "R"))
    result = {"tmin": {}, "tmax": {}, "cumul": {}}
    for source in ("v11", *CHAINS):
        if source not in tables or tables[source].loc[chosen, "Temperature"].isna().any():
            continue
        own, drops = (tables[source].loc[chosen, column].to_numpy(dtype=float).reshape(shape) for column in ("Temperature", "Rain"))
        result["tmin"][source] = scores(own.min(axis=1) - temperature.min(axis=1))
        result["tmax"][source] = scores(own.max(axis=1) - temperature.max(axis=1))
        result["cumul"][source] = scores(drops[:, :fc.HORIZON].sum(axis=1) - water[:, :fc.HORIZON].sum(axis=1))
    return result


def read(paths):
    """Réunit des prévisions en un tableau trié."""
    table = pd.concat([pd.read_csv(path) for path in paths], ignore_index=True)
    table["emission"], table["heure"] = pd.to_datetime(table["emission"]), pd.to_datetime(table["heure"])
    return table.sort_values(["emission", "echeance"]).reset_index(drop=True)


def write_comparison(hourly, issues, now):
    """Compare les deux versions sur les émissions qu'elles ont en commun, et écrit le résultat."""
    past = hourly[hourly.index < now.floor("h")]  # l'heure en cours est incomplète
    own = read([fc.forecast_path(issue) for issue in issues])
    finished = set(fc.complete_forecasts(own, past)["emission"]) if len(own) else set()
    running = fc.running_forecasts(own, past, now.floor("h"))
    used = sorted(finished | set(running))
    content = {"debut": START.strftime("%Y-%m-%d"), "fin": END.strftime("%Y-%m-%d"), "prevues": len(fc.departures(START, END)), "fait": now.strftime("%Y-%m-%d %H:%M"),
               "emissions": len(issues), "terminees": len(finished), "en_cours": len(set(running) - finished)}
    other = read([path_of(issue) for issue in issues])
    delay = pd.to_datetime(other.groupby("emission")["calcul"].first()) - other.groupby("emission")["emission"].first()
    content["reconstituees"] = int((delay > LATE).sum())
    if used:
        keys = ["emission", "echeance"]
        tables = {"v11": own[own["emission"].isin(used)].reset_index(drop=True), "v15": other[other["emission"].isin(used)].reset_index(drop=True)}
        # autres chaînes (scripts/forecast_v121.py, forecast_v131.py et forecast_v133.py) ; une émission qu'elles n'ont pas encore reste vide
        for chain in ("v121", "v131", "v133"):
            paths = [path for path in (CHAINS[chain] / fc.forecast_path(issue).relative_to(fc.OUT) for issue in issues) if path.exists()]
            if not paths:
                continue
            second = read(paths)
            content[chain] = {"emissions": len(paths), "reconstituees": int((pd.to_datetime(second.groupby("emission")["calcul"].first()) - second.groupby("emission")["emission"].first() > LATE).sum())}
            if second["emission"].isin(used).any():
                tables[chain] = tables["v11"][[*keys, "heure"]].merge(second.drop(columns="heure"), on=keys, how="left")
        for name, table in fc.load_nwp(used).items():
            tables[name] = tables["v11"][[*keys, "heure"]].merge(table.drop(columns="heure"), on=keys, how="left")
        content.update(compare(tables, past, now), extremes=extremes(tables, past, finished))
    RESULT.write_text(json.dumps(content, separators=(",", ":"), allow_nan=False))
    return content


def main():
    """Calcule les prévisions V1.1.6 qui manquent, puis met à jour la comparaison."""
    now, hourly = now_paris(), fc.load_hourly()
    issues = [issue for issue in pd.date_range(START, now, freq="3h") if fc.forecast_path(issue).exists()]
    with ProcessPoolExecutor() as pool:
        for issue in issues:
            path = path_of(issue)
            if path.exists():
                continue
            table = forecast(hourly, issue, pool)
            if table is None:
                continue
            chance = own_chance(issue)
            table["RainChanceV11"] = chance if chance else np.nan
            table["calcul"] = now.strftime("%Y-%m-%d %H:%M")  # heure du calcul : dit si la prévision a été reconstituée
            path.parent.mkdir(parents=True, exist_ok=True)
            table.to_csv(path, index=False)
            print(f"Prévision V1.1.6 écrite : {path.relative_to(fc.ROOT)}")
    fc.write_chain_matrices("v116", FOLDER, FOLDER / "rejeu-2026.csv.gz")
    compared = [issue for issue in issues if issue <= END and path_of(issue).exists()]
    if compared and now <= END + pd.Timedelta(days=3):  # ensuite, le bilan de janvier est définitif
        content = write_comparison(hourly, compared, now)
        print({key: content[key] for key in ("emissions", "terminees", "en_cours", "reconstituees")})
        print({column: (entry["scores"], entry.get("gain")) for column, entry in content.get("variables", {}).items()})


if __name__ == "__main__":
    main()
