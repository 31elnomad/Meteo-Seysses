"""Poids des versions, pour la page Méthode : data/previsions/poids.json.

  sans option   une fois par jour : poids des régressions au dernier départ de 0 h (V1.1.1 et V1.1.6). Quelques secondes.
  --methodes    mesure aussi l'influence des relevés sur l'arbre et les réseaux de la V1.2.2. À refaire quand ils sont réappris (demande lightgbm).
Un poids dit de combien change la prévision quand la variable monte d'un écart-type, les autres restant égales.
L'influence d'une famille de relevés est mesurée pareil pour toutes les méthodes : on mélange au hasard ses valeurs d'un jour à l'autre, et on
regarde de combien la prévision change (racine de la moyenne des carrés). Une famille se lit mieux qu'un poids seul, car ses variables se ressemblent.
"""
import argparse
import json

import numpy as np
import pandas as pd

import essai_v12 as essai
import forecast as fc
import forecast_v15 as v116

RESULT = fc.OUT / "poids.json"
DATES = ["heure (sinus)", "heure (cosinus)", "date (sinus)", "date (cosinus)"]
SUN = ["lever du soleil", "coucher du soleil", "durée du jour", "soleil au départ", "soleil à l'heure prévue", "soleil d'ici là"]
NAMES = ["température", "humidité", "pression", "vent moyen", "vent vers l'est", "vent vers le nord", "rafale", "température, 1 h avant", "température, 3 h avant",
         "température, 6 h avant", "température, 24 h avant", "pression, évolution en 3 h", "pression, évolution en 6 h", "pression, évolution en 24 h",
         "température moyenne sur 24 h", "pluie, dernière heure", "pluie sur 3 h", "pluie sur 24 h", *DATES, *SUN]
UNITS = ["°C", "%", "hPa", *["km/h"] * 4, *["°C"] * 4, *["hPa"] * 3, "°C"]  # les autres variables n'ont pas d'unité parlante
TARGETS = {**{column: key for column, (key, _) in fc.VARIABLES.items()}, "U": "U", "V": "V"}
SAMPLE = 1200  # départs tirés au hasard pour mesurer l'influence des relevés
GROUPS = {"T": "température", "H": "humidité", "P": "pression", "W": "vent", "R": "pluie", "S": "heure, date et soleil"}
FAMILIES = np.array([*"THPWWWWTTTTPPPTRRR", *"S" * 10])  # famille de chaque variable de NAMES


def ridge(x, y):
    """Régression ridge : constante, et changement de la prévision pour +1 de chaque colonne. Même calcul que essai_v12.solve."""
    mean, scale = x.mean(axis=0), x.std(axis=0)
    scale[~(scale > 1e-9)] = 1
    z = (x - mean) / scale
    weights = np.linalg.solve(z.T @ z + fc.RIDGE * np.eye(x.shape[1]), z.T @ (y - y.mean())) / scale
    return y.mean() - mean @ weights, weights


def influence(x, weights, families):
    """Changement de la prévision quand on mélange les valeurs d'une famille : √2 × l'écart-type de ce qu'elle apporte à la somme."""
    return [round(float(np.sqrt(2) * np.std(x[:, families == family] @ weights[families == family])), 3) for family in GROUPS]


def lead_weights(hourly, features, issue, lead):
    """Poids d'une échéance : {version: {grandeur: (constante, poids)}}, écarts-types, et variables du départ mises à l'échelle."""
    known_until, target = len(features) - lead - 1, features.index + (lead + 1) * essai.HOUR
    x = essai.inputs(features.to_numpy(), features.index + essai.HOUR, lead, "v13")
    now = essai.inputs(features.ffill().to_numpy()[-1:], pd.DatetimeIndex([issue]), lead, "v13")
    complete = ~np.isnan(x).any(axis=1)
    center, width = x[complete].mean(axis=0), x[complete].std(axis=0)
    width[~(width > 1e-9)] = 1
    x, now = (x - center) / width, (now - center) / width
    away = np.abs((features.index + essai.HOUR).hour.to_numpy() - issue.hour)
    near = np.minimum(away, 24 - away) <= 1  # V1.1.6 : départs de la même heure, à une heure près
    seasonal, count = essai.by_season(x, target), x.shape[1]
    year = 2 * np.pi * (issue + lead * essai.HOUR).dayofyear / 366
    found, moved = {"v11": {}, "v116": {}}, {"v11": {}, "v116": {}}
    for name, key in TARGETS.items():
        y = hourly[key].shift(-lead - 1).to_numpy()
        if name == "Rain":
            y = np.log1p(np.clip(y, 0, None))
        valid = complete & ~np.isnan(y) & (np.arange(len(x)) < known_until)
        found["v11"][name] = ridge(x[valid][:, :22], y[valid])
        moved["v11"][name] = influence(x[valid][:, :22], found["v11"][name][1], FAMILIES[:22])
        if name == "Rain":  # V1.1.6 : régression logistique, « pleut-il ? »
            rain = hourly[key].shift(-lead - 1).to_numpy()[valid]
            weights = essai.logistic(seasonal[valid], (rain >= essai.WET).astype(float))
            base, weights = weights[0], weights[1:]
        else:
            base, weights = ridge(seasonal[valid & near], y[valid & near])
        rows = valid if name == "Rain" else valid & near
        moved["v116"][name] = influence(seasonal[rows], weights, np.tile(FAMILIES, 3))
        # le poids du jour : a + b·cos(date) + c·sin(date)
        found["v116"][name] = base, weights[:count] + weights[count:2 * count] * np.cos(year) + weights[2 * count:] * np.sin(year)
    return found, width, now[0], moved


def regressions(hourly, issue):
    """Poids de toutes les échéances au départ `issue`, appris sur les seuls relevés antérieurs."""
    past = hourly[hourly.index < issue]
    features = fc.base_features(past)
    parts = [lead_weights(past, features, issue, lead) for lead in range(fc.POINTS)]
    tables = {version: {name: np.array([part[0][version][name][1] for part in parts]).T.round(3).tolist() for name in TARGETS} for version in ("v11", "v116")}
    moved = {version: {name: np.array([part[3][version][name] for part in parts]).T.tolist() for name in TARGETS} for version in ("v11", "v116")}
    return {"familles": moved, "emission": issue.strftime("%Y-%m-%d %H:%M"), "noms": NAMES, "unites": UNITS, "groupes": list(GROUPS.values()), "ecarts": parts[0][1].round(2).tolist()[:len(UNITS)], **tables}


def group_of(name):
    """Famille d'une variable de l'arbre ou du réseau ; le point de rosée compte avec l'humidité."""
    return "H" if name[0] in "HD" else "R" if name.startswith("sec") else "W" if name[0] in "UVG" else "T" if name.startswith("ecart") else name[0]


def moves(predict, x, start, families, own):
    """Influence de chaque famille : {famille: changement par échéance}. `x` : départs x ... x variables ; `start` : dernière valeur du paramètre."""
    order, reference, out = np.random.default_rng(0).permutation(len(x)), predict(x), []
    for family in GROUPS:
        mixed, columns = x.copy(), np.flatnonzero(families == family)
        mixed[..., columns] = x[order][..., columns]
        # ces méthodes prévoient l'écart à la dernière valeur : elle est mélangée aussi, avec sa famille
        gap = predict(mixed) - reference + ((start[order] - start)[:, None] if family == own else 0)
        out.append(np.sqrt(np.nanmean(gap ** 2, axis=0)).astype(float).round(3).tolist())
    return out


def methods(hourly):
    """Influence des relevés sur l'arbre et sur les réseaux de la V1.2.2, à chaque échéance."""
    import lightgbm as lgb

    import essai_v121 as v121
    import forecast_v121 as live
    hourly = v121.regular(hourly[hourly.index < v116.START])
    now, models = v121.state(hourly), live.load()
    wanted = v121.sequence(hourly, now, np.arange(v121.FIRST, len(hourly) - fc.POINTS))
    position = v121.FIRST + np.sort(np.random.default_rng(1).choice(np.flatnonzero(~np.isnan(wanted).any(axis=1)), SAMPLE, replace=False))
    found, filled = {"arbre": {}, "reseau": {}}, hourly.ffill(limit=6)
    sequence = v121.sequence(hourly, now, position)
    # mêmes variables et même ordre que essai_v121.sequence
    order = np.array([*"T" * 33, *"H" * 66, *"P" * 33, *"W" * 68, *"R" * 17, *"THHP", *"TTHRRT", *"S" * 19])
    assert len(order) == sequence.shape[1]
    for k, (key, column) in enumerate(v121.COLUMNS.items()):
        own, start = group_of(key), filled[key].to_numpy()[position]
        x = v121.rows(hourly, now, position, key)[0]
        families = np.array([group_of(name) for name in now.columns] + ["-", *"S" * 6, *own * 5])
        assert len(families) == x.shape[1]
        booster = lgb.Booster(model_str=models["arbres"][key])
        cube = x.reshape(fc.POINTS, SAMPLE, -1).transpose(1, 0, 2)  # les lignes sont rangées échéance après échéance
        found["arbre"][column] = moves(lambda table: booster.predict(table.reshape(-1, table.shape[2])).reshape(SAMPLE, -1), cube, start, families, own)
        found["reseau"][column] = moves(lambda table: np.mean([v121.apply_network(weights, table)[:, k] for weights in models["reseaux"]], axis=0), sequence, start, order, own)
    found["nombre"] = int(sum(value.size for name, value in models["reseaux"][0].items() if name.startswith(("deep", "direct"))))
    return found


def main():
    """Met à jour le fichier de la page Méthode."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--methodes", action="store_true", help="mesure aussi l'influence des relevés sur l'arbre et les réseaux")
    args = parser.parse_args()
    content = json.loads(RESULT.read_text()) if RESULT.exists() else {}
    issue, hourly = v116.now_paris().normalize(), fc.load_hourly()
    if content.get("regressions", {}).get("emission") != issue.strftime("%Y-%m-%d %H:%M") and issue - essai.HOUR in hourly.index:
        content["regressions"] = regressions(hourly, issue)
    if args.methodes:
        content["methodes"] = methods(hourly)
    RESULT.write_text(json.dumps(content, ensure_ascii=False, separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    main()
