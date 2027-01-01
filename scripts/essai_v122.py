"""V1.2.2 : quantité de pluie, calculée à partir des risques sur 24 h. Seuls les relevés de la station servent.

Les versions précédentes additionnent 24 prévisions horaires, presque toujours trop faibles. Ici, le total vient des risques de la V1.1.6
(0,1, 1 et 5 mm ou plus sur 24 h, scripts/forecast_v16.py) : ils donnent la probabilité de quatre cas (sec, 0,1 à 1 mm, 1 à 5 mm, 5 mm ou
plus). Chaque probabilité est multipliée par la pluie moyenne de ce cas dans le passé, et les quatre produits sont additionnés.
Si le risque de 0,1 mm est trop faible, la prévision est « sec » : la limite est celle qui donne, dans le passé, autant de journées sèches
qu'il y en a eu. Le total est ensuite réparti entre les heures, en proportion du risque de pluie de chacune.
Le reste de la V1.2.2 est calculé par scripts/essai_v121.py (appelé V1.2.1 jusqu'au 01/01/2027). En direct : scripts/forecast_v121.py.

Toute l'année 2026 est rejouée. Au début de chaque mois, les régressions, les pluies moyennes et la limite sont recalculées, avec le passé
seulement. Aucun réglage n'a été choisi pour cet essai.
Résultat : data/previsions/essai-v1-2-2.json, affiché par pages/pluie24h.js ; la pluie heure par heure est écrite dans le rejeu de la V1.2.2,
lu par essai_v12.py.
Lancer : python scripts/essai_v121.py, python scripts/essai_v122.py, puis python scripts/essai_v12.py
"""
import json
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pandas as pd

import essai_v12 as essai
import forecast as fc
import forecast_v16 as risk

REPLAY = fc.OUT / "v1-5" / "rejeu-2026.csv.gz"  # V1.1.6 rejouée sur 2026
RESULT = fc.OUT / "essai-v1-2-2.json"
LIMITS = np.array(risk.LIMITS) - risk.MARGIN
VERSIONS = ("v11", "v116", "v122")
CLASSES = ((0, 0.1), (0.1, 1), (1, 5), (5, 10), (10, np.inf))  # pluie observée sur 24 h (mm)


def shares(chance):
    """Risques de dépasser chaque seuil (lignes x 3) -> probabilité de chacun des quatre cas (lignes x 4)."""
    chance = np.asarray(chance, dtype=float)
    return np.column_stack([1 - chance[:, 0], chance[:, 0] - chance[:, 1], chance[:, 1] - chance[:, 2], chance[:, 2]])


def typical(total):
    """Pluie moyenne (mm) de chaque cas dans le passé ; 0 quand il fait sec."""
    place = np.digitize(total, LIMITS)
    return np.array([0.0, *(total[place == k].mean() for k in (1, 2, 3))])


def dry_limit(before, total):
    """Risque de 0,1 mm au-dessous duquel on annonce « sec » : autant de journées sèches annoncées qu'observées dans le passé."""
    return float(np.quantile(before, np.mean(total < LIMITS[0])))


def amounts(chance, before, total):
    """Quantités prévues (mm), avec et sans la règle du temps sec. before : risques du passé ; total : pluie tombée ensuite."""
    known = ~np.isnan(before).any(axis=1) & ~np.isnan(total)
    raw = shares(chance) @ typical(total[known])
    return np.where(chance[:, 0] < dry_limit(before[known, 0], total[known]), 0.0, raw), raw


def spread(total, chance):
    """Répartit un total de 24 h (mm) entre les échéances, en proportion du risque de pluie de chaque heure ; centièmes de mm.

    La somme des 24 premières heures redonne le total. La 25e échéance, hors du total, suit la même proportion."""
    chance = np.maximum(np.asarray(chance, dtype=float), 1e-6)
    ideal = 100 * total * chance / chance[:risk.HOURS].sum()
    parts = np.floor(ideal + 1e-9)
    missing = int(round(100 * total - parts[:risk.HOURS].sum()))
    parts[np.argsort(-(ideal - parts)[:risk.HOURS], kind="stable")[:missing]] += 1  # l'arrondi ne doit rien perdre
    return parts / 100


def live(hourly, issue, chance):
    """Pluie heure par heure (mm) d'une émission, avec les seuls relevés d'avant ; None si les risques ne peuvent pas être calculés."""
    past = hourly[hourly.index < issue]
    found, before = risk.risks_and_past(past, fc.base_features(past), pd.DatetimeIndex([issue]))
    if np.isnan(found).any():
        return None
    total = past["R"].rolling(risk.HOURS, min_periods=risk.HOURS).sum().shift(-risk.HOURS).to_numpy()
    return spread(float(amounts(found, before, total)[0].round(1)[0]), chance)


def write_hours(hourly, issues, total):
    """Écrit la pluie heure par heure dans le rejeu de la V1.2.2, avec le risque horaire de la V1.1.6 et celui des deux premières heures."""
    features = fc.base_features(hourly)
    with ProcessPoolExecutor() as pool:
        parts = list(pool.map(essai.run_lead, [(hourly, features, issues, lead, ("v14",)) for lead in range(fc.POINTS)]))
    chance = np.column_stack([part["v15"]["chance"].to_numpy() for part in parts])
    table = pd.read_csv(essai.OTHER)
    near = table["risque"].to_numpy().reshape(-1, fc.POINTS)
    if list(table["emission"].unique()) != list(issues.strftime("%Y-%m-%d %H:%M")):
        raise ValueError("Le rejeu de la V1.2.2 ne couvre pas les mêmes émissions.")
    table["Rain"] = np.concatenate([spread(amount, hours) for amount, hours in zip(total, np.where(np.isnan(near), chance, near))])
    table.to_csv(essai.OTHER, index=False, compression={"method": "gzip", "mtime": 0})


def replay(hourly, issues):
    """Rejoue les émissions, mois par mois : avec et sans la règle du temps sec."""
    features = fc.base_features(hourly)
    total = hourly["R"].rolling(risk.HOURS, min_periods=risk.HOURS).sum().shift(-risk.HOURS).to_numpy()  # pluie des 24 h qui suivent chaque heure
    final, raw = np.full(len(issues), np.nan), np.full(len(issues), np.nan)
    for month in issues.strftime("%Y-%m").unique():
        mine = issues.strftime("%Y-%m") == month
        chance, before = risk.risks_and_past(hourly, features, issues[mine])  # before : vide pour les heures dont la suite n'est pas encore observée
        final[mine], raw[mine] = amounts(chance, before, total)
    return final.round(1), raw.round(1)


def totals_of(table, issues):
    """Pluie prévue sur 24 h par une version heure par heure."""
    table = table[table["echeance"] < risk.HOURS]
    return table.groupby("emission")["Rain"].sum().reindex(issues).to_numpy()


def gain(own, new, blocks):
    """Baisse de la RMSE (%), avec sa fourchette à 95 % : des blocs entiers sont tirés au sort."""
    value = 100 * (1 - float(np.sqrt((new ** 2).mean() / (own ** 2).mean())))
    return [round(value, 1), *(round(v, 1) for v in essai.spread(own, new, blocks))]


def scores(found, truth, blocks):
    """Scores de chaque version sur les mêmes émissions. found : {version : totaux prévus}."""
    result = {"n": len(truth), "observe": round(float(truth.mean()), 2), "versions": {}}
    dry = truth < LIMITS[0]
    for name, predicted in found.items():
        error, said = predicted - truth, predicted < LIMITS[0]
        result["versions"][name] = {"rmse": round(float(np.sqrt((error ** 2).mean())), 2), "mae": round(float(np.abs(error).mean()), 2), "moyenne": round(float(predicted.mean()), 2),
                                    "sec": [round(100 * float(said.mean()), 1), round(100 * float((said == dry).mean()), 1)]}  # part annoncée sèche, part de réponses justes
    result["observe_sec"] = round(100 * float(dry.mean()), 1)
    result["gain"] = {name: gain(found[name] - truth, found["v122"] - truth, blocks) for name in found if name != "v122"}
    return result


def main():
    """Rejoue 2026, compare aux versions heure par heure et écrit les résultats."""
    hourly = fc.load_hourly()
    hourly = hourly[hourly.index < pd.Timestamp("2027-01-01")]
    archived, second = essai.archive(hourly), pd.read_csv(REPLAY, parse_dates=["emission"])
    issues = pd.DatetimeIndex(sorted(archived["emission"].unique()))
    final, raw = replay(hourly, issues)
    write_hours(hourly, issues, final)
    truth = risk.totals_after(hourly, issues)
    found = {"v11": totals_of(archived, issues), "v116": totals_of(second, issues), "v122": final}
    known = np.all([~np.isnan(values) for values in (truth, *found.values())], axis=0)
    issues, truth, raw, found = issues[known], truth[known], raw[known], {name: values[known] for name, values in found.items()}
    weeks, days = issues.strftime("%G-%V").to_numpy(), ((issues - issues[0].normalize()).days // 3).to_numpy()
    seasons = np.array([fc.season_name(issue) for issue in issues])
    groups = [("total", np.ones(len(issues), dtype=bool), weeks), ("fin", np.asarray(issues.month > 6), weeks)]
    groups += [(name, seasons == name, weeks) for name in dict.fromkeys(seasons)]
    groups += [(name, np.asarray(issues.strftime("%Y-%m") == name), days) for name in issues.strftime("%Y-%m").unique()]
    content = {"debut": issues[0].strftime("%Y-%m-%d"), "fin": issues[-1].strftime("%Y-%m-%d"),
               "periodes": {name: scores({key: values[part] for key, values in found.items()}, truth[part], blocks[part]) for name, part, blocks in groups if part.sum() >= 100},
               "classes": []}
    for low, high in CLASSES:
        part = (truth >= low - risk.MARGIN) & (truth < high - risk.MARGIN)
        content["classes"].append({"de": low, "a": None if high == np.inf else high, "n": int(part.sum()), "observe": round(float(truth[part].mean()), 1), **{name: round(float(values[part].mean()), 1) for name, values in found.items()}})
    content["sans_sec"] = scores({**found, "v122": raw}, truth, weeks)["versions"]["v122"]
    RESULT.write_text(json.dumps(content, separators=(",", ":"), allow_nan=False))
    print(json.dumps({key: content["periodes"][key] for key in ("total", "fin")}, indent=1), json.dumps(content["classes"]), content["sans_sec"])
    print({name: (entry["observe"], entry["gain"]["v116"]) for name, entry in content["periodes"].items()})


if __name__ == "__main__":
    main()
