"""V1.1.6 : risque que la pluie des 24 h dépasse 0,1, 1 et 5 mm (appelée V1.1.7 jusqu'au 01/01/2027).

Avec la station seule, la quantité de pluie ne se prévoit presque pas ; le risque de dépasser un seuil, si.
Chaque seuil a sa régression logistique, apprise sur les totaux de 24 h du passé, avec les variables de la V1.1.3
(relevés récents, tendances, date, course du soleil). Réglage choisi sur janvier à juin 2026.
Les prévisions heure par heure de la V1.1.6 sont calculées par forecast_v15.py.

Chaque exécution calcule les émissions de la V1.1.1 depuis le 01/01/2027 à 0 h qui manquent
(data/previsions/v1-6/AAAA/MM/AAAA-MM-JJ_HH.json), avec les seuls relevés connus à leur heure, puis met à jour
la vérification dans data/previsions/risques-24h.json (affichée par pages/risques.js).
Lancer : python scripts/forecast_v16.py            (--rejeu : rejoue aussi toute l'année 2026)
"""
import argparse
import json

import numpy as np
import pandas as pd

import essai_v12 as essai
import forecast as fc
from forecast_v15 import END, LATE, MIN_DAYS, START, now_paris

FOLDER, RESULT = fc.OUT / "v1-6", fc.OUT / "risques-24h.json"
LIMITS = (0.1, 1, 5)  # mm en 24 h
HOURS = 24
MIDDLE = 12  # échéance, au milieu de la période, pour la position du soleil
PENALTY = 300.0
MARGIN = 1e-6  # les totaux sont des sommes de nombres à virgule
CLASSES = (0.1, 0.2, 0.4, 0.6, 0.8)  # classes de risque pour la fiabilité


def path_of(issue):
    """Fichier de la V1.1.6 pour une émission."""
    return FOLDER / fc.forecast_path(issue).relative_to(fc.OUT).with_suffix(".json")


def risks(hourly, features, issues):
    """Risque (0 à 1) de dépasser chaque seuil sur les 24 h après chaque émission : tableau émissions x seuils."""
    return risks_and_past(hourly, features, issues)[0]


def risks_and_past(hourly, features, issues):
    """Risques de chaque émission, et risques que les mêmes régressions donnent à toutes les heures du passé (NaN si inconnus).

    Les régressions n'apprennent que sur les totaux entièrement observés avant la première émission de la liste."""
    first = features.index + essai.HOUR
    position = features.index.get_indexer(issues - essai.HOUR)
    x = essai.inputs(features.to_numpy(), first, MIDDLE, "v12s")
    now = essai.inputs(features.ffill().to_numpy()[position], issues, MIDDLE, "v12s")
    total = hourly["R"].rolling(HOURS, min_periods=HOURS).sum().shift(-HOURS).to_numpy()
    rows, known = np.arange(len(x)), ~np.isnan(x).any(axis=1)
    before = known & (rows <= position[0])
    mean, scale = x[before].mean(axis=0), x[before].std(axis=0)
    scale[scale < 1e-9] = 1
    x, now = np.clip((x - mean) / scale, -5, 5), np.clip((now - mean) / scale, -5, 5)
    past = known & ~np.isnan(total) & (rows < position[0] - HOURS + 1)
    result, before_now = np.empty((len(issues), len(LIMITS))), np.full((len(x), len(LIMITS)), np.nan)
    for k, limit in enumerate(LIMITS):
        weights = essai.logistic(x[past], (total[past] >= limit - MARGIN).astype(float), PENALTY)
        result[:, k] = 1 / (1 + np.exp(-np.clip(weights[0] + now @ weights[1:], -500, 500)))
        before_now[past, k] = 1 / (1 + np.exp(-np.clip(weights[0] + x[past] @ weights[1:], -500, 500)))
    return np.minimum.accumulate(result, axis=1), np.minimum.accumulate(before_now, axis=1)  # dépasser 5 mm ne peut pas être plus probable que dépasser 1 mm


def forecast(hourly, issue):
    """Risques d'une émission, ou None sans relevé juste avant, comme pour les prévisions horaires."""
    past = hourly[hourly.index < issue]
    if past.empty or past.index[-1] != issue - essai.HOUR or past.iloc[-1].isna().all():
        return None
    return risks(past, fc.base_features(past), pd.DatetimeIndex([issue]))[0]


def own_risks(issue):
    """Les mêmes risques selon la V1.1.1 : part de ses 25 scénarios ; None s'ils ne sont plus gardés."""
    path = fc.OUT / "marges" / fc.forecast_path(issue).relative_to(fc.OUT).with_suffix(".json")
    hours = json.loads(path.read_text()).get("scenarios", {}).get("Rain") if path.exists() else None
    if not hours or len(hours) < HOURS:
        return None
    totals = np.array(hours[:HOURS]).sum(axis=0)
    return [float(np.mean(totals >= limit - MARGIN)) for limit in LIMITS]


def totals_after(hourly, issues):
    """Pluie observée sur les 24 h après chaque émission ; NaN si une heure manque."""
    series = hourly["R"].rolling(HOURS, min_periods=HOURS).sum()
    return series.reindex(issues + (HOURS - 1) * essai.HOUR).to_numpy()


def verify(chance, wet, blocks=None):
    """Risque moyen annoncé, fréquence observée, score de Brier, gain (%) sur la fréquence moyenne, et fiabilité par classe."""
    chance, wet = np.asarray(chance, dtype=float), np.asarray(wet, dtype=float)
    error, base = (chance - wet) ** 2, (wet.mean() - wet) ** 2
    result = {"n": len(wet), "annonce": round(100 * float(chance.mean()), 1), "observe": round(100 * float(wet.mean()), 1), "brier": round(float(error.mean()), 4)}
    if blocks is not None and base.mean() > 0:
        table = pd.DataFrame({"a": base, "b": error}).groupby(np.asarray(blocks)).sum().to_numpy()
        draws = table[np.random.default_rng(1).integers(0, len(table), (1000, len(table)))].sum(axis=1)
        result["gain"] = round(100 * float(1 - error.mean() / base.mean()), 1)
        result["fourchette"] = [round(float(v), 1) for v in np.percentile(100 * (1 - draws[:, 1] / draws[:, 0]), [2.5, 97.5])]
        place = np.digitize(chance, CLASSES)
        result["classes"] = [[round(100 * float(chance[place == k].mean()), 1), round(100 * float(wet[place == k].mean()), 1), int((place == k).sum())]
                             for k in range(len(CLASSES) + 1) if (place == k).sum() >= 20]
    return result


def paired(own, new, wet, blocks=None):
    """Compare deux risques sur les mêmes prévisions : baisse (%) de l'erreur de Brier de la V1.1.1 (own) à la V1.1.6 (new)."""
    own, new, wet = (np.asarray(values, dtype=float) for values in (own, new, wet))
    first, second = (own - wet) ** 2, (new - wet) ** 2
    result = {"n": len(wet), "observe": round(100 * float(wet.mean()), 1), "annonce": [round(100 * float(v.mean()), 1) for v in (own, new)],
              "brier": [round(float(v.mean()), 4) for v in (first, second)], "gain": round(100 * float(1 - second.sum() / first.sum()), 1) if first.sum() > 0 else None}
    if blocks is not None and first.sum() > 0:
        table = pd.DataFrame({"a": first, "b": second}).groupby(np.asarray(blocks)).sum().to_numpy()
        draws = table[np.random.default_rng(1).integers(0, len(table), (1000, len(table)))].sum(axis=1)
        draws = draws[draws[:, 0] > 0.05 * first.sum()]  # un mois sec peut donner un tirage presque sans erreur
        result["fourchette"] = [round(float(v), 1) for v in np.percentile(100 * (1 - draws[:, 1] / draws[:, 0]), [2.5, 97.5])]
    return result


def own_replay(hourly, issues):
    """Risques de la V1.1.1 rejoués, avec sa vraie méthode : les 25 scénarios de pluie tirés des prévisions passées (forecast.py).

    NaN tant qu'il n'y a pas assez de prévisions passées, comme sur le site à l'époque (début 2026)."""
    table = essai.archive(hourly)
    predicted, observed, _ = fc.series(table, hourly, "Rain")
    predicted, observed = (np.asarray(values, dtype=float).reshape(-1, fc.POINTS) for values in (predicted, observed))
    emissions = pd.DatetimeIndex(table["emission"].to_numpy()[::fc.POINTS])
    result = np.full((len(issues), len(LIMITS)), np.nan)
    for i, issue in enumerate(issues):
        gap = np.abs(emissions.hour.to_numpy() - issue.hour)
        pool = (emissions + fc.POINTS * essai.HOUR <= issue) & (np.minimum(gap, 24 - gap) <= 3)
        if not pool.any():
            continue
        members = fc.rain_scenarios(predicted[emissions.get_loc(issue)], predicted[pool], observed[pool], emissions[pool], np.zeros(fc.SCENARIOS))
        if members is not None:
            totals = members.round(1)[:HOURS].sum(axis=0)
            result[i] = [np.mean(totals >= limit - MARGIN) for limit in LIMITS]
    return result


def replay(hourly):
    """Rejoue toutes les émissions terminées de 2026, avec des régressions refaites au début de chaque mois, et les compare à la V1.1.1."""
    issues = pd.DatetimeIndex(sorted(essai.archive(hourly)["emission"].unique()))
    issues = issues[issues < START]
    features = fc.base_features(hourly)
    chance = np.vstack([risks(hourly, features, issues[issues.month == month]) for month in range(1, 13) if (issues.month == month).any()])
    total = totals_after(hourly, issues)
    weeks = issues.to_period("W").astype(str).to_numpy()
    result = {}
    for name, chosen in (("annee", issues.month <= 12), ("debut", issues.month <= 6), ("fin", issues.month > 6)):
        chosen = np.asarray(chosen) & ~np.isnan(total)
        result[name] = [verify(chance[chosen, k], total[chosen] >= limit - MARGIN, weeks[chosen]) for k, limit in enumerate(LIMITS)]
    # face à la V1.1.1, sur les émissions où elle a ses 25 scénarios
    own = own_replay(hourly, issues)
    both = ~np.isnan(own).any(axis=1) & ~np.isnan(total)
    days = ((issues - START).days // 3).to_numpy()
    groups = [("total", np.ones(len(issues), dtype=bool), weeks), ("fin", np.asarray(issues.month > 6), weeks)]
    groups += [(name, np.array([fc.season_name(issue) == name for issue in issues]), weeks) for name in dict.fromkeys(fc.season_name(issue) for issue in issues)]
    groups += [(f"2026-{month:02d}", np.asarray(issues.month == month), days) for month in range(1, 13)]
    result["face_v11"] = {"debut": issues[both][0].strftime("%Y-%m-%d"), "periodes": {}}
    for name, chosen, blocks in groups:
        chosen = chosen & both
        if chosen.sum() >= 100:  # moins de deux semaines : pas de score
            result["face_v11"]["periodes"][name] = [paired(own[chosen, k], chance[chosen, k], total[chosen] >= limit - MARGIN, blocks[chosen]) for k, limit in enumerate(LIMITS)]
    result["face_v11"]["fiabilite"] = [[verify(risk[both, k], total[both] >= limit - MARGIN, weeks[both])["classes"] for risk in (own, chance)] for k, limit in enumerate(LIMITS)]
    return result


def live(hourly, issues):
    """Test en vrai de janvier 2027 : V1.1.1 et V1.1.6, sur les mêmes émissions terminées."""
    issues = [issue for issue in issues if issue <= END]
    contents = [json.loads(path_of(issue).read_text()) for issue in issues]
    total = totals_after(hourly, pd.DatetimeIndex(issues))
    done = [(issue, content, value) for issue, content, value in zip(issues, contents, total) if not np.isnan(value) and content["v11"]]
    result = {"debut": START.strftime("%Y-%m-%d"), "fin": END.strftime("%Y-%m-%d"), "prevues": len(pd.date_range(START, END, freq="3h")), "emissions": len(issues), "terminees": len(done),
              "reconstituees": sum(content["reconstituee"] for content in contents), "seuils": []}
    if done:
        days = [(issue - START).days for issue, _, _ in done]
        blocks = [day // 3 for day in days] if len(set(days)) >= MIN_DAYS else None
        for k, limit in enumerate(LIMITS):
            own, new = ([content[source][k] / 100 for _, content, _ in done] for source in ("v11", "v16"))
            result["seuils"].append(paired(own, new, [value >= limit - MARGIN for _, _, value in done], blocks))
    return result


def main():
    """Calcule les risques qui manquent, puis met à jour la vérification."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--rejeu", action="store_true", help="rejoue aussi l'année 2026")
    args = parser.parse_args()
    now, hourly = now_paris(), fc.load_hourly()
    hourly = hourly[hourly.index < now.floor("h")]  # l'heure en cours est incomplète
    for issue in pd.date_range(START, now, freq="3h"):
        if path_of(issue).exists() or not fc.forecast_path(issue).exists():
            continue
        chance = forecast(hourly, issue)
        if chance is None:
            continue
        own = own_risks(issue)
        content = {"emission": issue.strftime("%Y-%m-%d %H:%M"), "fin": (issue + HOURS * essai.HOUR).strftime("%Y-%m-%d %H:%M"), "seuils": LIMITS,
                   "v16": [round(100 * float(v)) for v in chance], "v11": [round(100 * v) for v in own] if own else None, "reconstituee": bool(now - issue > LATE)}
        path_of(issue).parent.mkdir(parents=True, exist_ok=True)
        path_of(issue).write_text(json.dumps(content, separators=(",", ":")))
        print(content)
    previous = json.loads(RESULT.read_text()) if RESULT.exists() else {}
    issues = [issue for issue in pd.date_range(START, now, freq="3h") if path_of(issue).exists()]
    content = {"fait": now.strftime("%Y-%m-%d %H:%M"), "seuils": LIMITS, "rejeu": replay(hourly) if args.rejeu else previous.get("rejeu"), "direct": live(hourly, issues) if issues else None}
    RESULT.write_text(json.dumps(content, separators=(",", ":"), allow_nan=False))
    print(content["direct"])


if __name__ == "__main__":
    main()
