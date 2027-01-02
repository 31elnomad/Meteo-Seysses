"""Chiffres et courbes de la page Cours (pages/cours.html), calculés sur les relevés de la station.

À lancer à la main, quand un cours change : python scripts/cours.py   (demande lightgbm)
Écrit data/cours.json. Apprentissage : avant 2026 ; vérification : année 2026.
"""

import json

import lightgbm
import numpy as np
import pandas as pd

import essai_v12 as essai
import forecast as fc
import membres_v117 as membres

LEAD = 6  # échéance des exemples, en heures
SMALL = 30  # nombre d'exemples du « petit » apprentissage
TREE = dict(objective="l2", learning_rate=0.05, num_leaves=31, min_data_in_leaf=40, verbosity=-1, seed=0, num_threads=4)


def rmse(error):
    """Erreur quadratique moyenne, en ignorant les cases vides."""
    return float(np.sqrt(np.nanmean(np.square(error))))


def table(hourly, key="T", lead=LEAD):
    """Variables de la V1.1.1, valeur à prévoir et heure, sans les lignes incomplètes."""
    features = fc.base_features(hourly)
    x = np.column_stack([features, fc.calendar(hourly.index + pd.Timedelta(hours=lead))])
    y = hourly[key].shift(-lead).to_numpy()
    good = ~(np.isnan(x).any(axis=1) | np.isnan(y))
    return x[good], y[good], hourly.index[good]


def ridge(x, y, penalty):
    """Comme forecast.ridge_fit, avec la pénalité de son choix."""
    before, fc.RIDGE = fc.RIDGE, penalty
    try:
        return fc.ridge_fit(x, y)
    finally:
        fc.RIDGE = before


def line(hourly):
    """Cours 3 : une seule variable. Nuage de points et erreur selon la pente."""
    both = pd.DataFrame({"x": hourly["T"], "y": hourly["T"].shift(-LEAD)})[lambda d: d.index.hour == 6].dropna()
    sample = both.sample(90, random_state=1)
    slope, constant = np.polyfit(sample.x, sample.y, 1)
    return {"points": sample.round(1).to_numpy().tolist(), "pente": round(slope, 2), "constante": round(constant, 1)}


def penalties(x, y, new):
    """Cours 4 : erreur sur le passé et sur 2026 selon la pénalité, avec peu puis beaucoup d'exemples."""
    values = [0.01, 0.1, 1, 3, 10, 30, 100, 300, 1000, 3000, 10000, 100000]
    old = np.flatnonzero(~new)
    draws = [np.random.default_rng(seed).choice(old, SMALL, replace=False) for seed in range(40)]
    out = {"lambda": values, "exemples": [SMALL, len(old)]}
    for name, groups in (("peu", draws), ("tout", [old])):
        rows = []
        for value in values:
            models = [ridge(x[g], y[g], value) for g in groups]
            rows.append([np.mean([rmse(fc.ridge_predict(m, x[g]) - y[g]) for m, g in zip(models, groups)]),
                         np.mean([rmse(fc.ridge_predict(m, x[new]) - y[new]) for m in models]),
                         np.mean([np.abs(m[2][1:]).max() for m in models])])
        out[name] = {k: [round(float(v), 2) for v in column] for k, column in zip(("passe", "nouveau", "poids"), zip(*rows))}
    return out


def leak(x, y, new):
    """Cours 5 : le même arbre, jugé avec un tirage au hasard, puis sur une année jamais vue."""
    mixed = np.random.default_rng(0).random(len(y)) < new.mean()
    out = {}
    for name, test in (("hasard", mixed), ("annee", new)):
        model = lightgbm.train({**TREE, "num_leaves": 255, "min_data_in_leaf": 5, "learning_rate": 0.1}, lightgbm.Dataset(x[~test], y[~test]), 600)
        out[name] = {"appris": round(rmse(model.predict(x[~test]) - y[~test]), 2), "verifie": round(rmse(model.predict(x[test]) - y[test]), 2)}
    return out


def rain(hourly):
    """Cours 6 : pluie dans 3 h, oui ou non. Comptes selon le seuil, et fiabilité des probabilités."""
    x, y, times = table(hourly, "R", 3)
    new, event = times >= "2026", (y >= 0.1).astype(float)
    mean, scale = x[~new].mean(axis=0), x[~new].std(axis=0)
    weights = essai.logistic((x[~new] - mean) / scale, event[~new])
    chance = 1 / (1 + np.exp(-(weights[0] + (x[new] - mean) / scale @ weights[1:])))
    seen = event[new] == 1
    counts = [[int((chance >= s)[seen].sum()), int((chance < s)[seen].sum()), int((chance >= s)[~seen].sum())] for s in np.arange(5, 95, 5) / 100]
    groups = np.digitize(chance, [0.05, 0.1, 0.2, 0.3, 0.5])
    return {"heures": int(len(seen)), "pluie": int(seen.sum()), "seuils": list(range(5, 95, 5)), "comptes": counts,
            "fiabilite": [[round(100 * chance[groups == g].mean()), round(100 * seen[groups == g].mean()), int((groups == g).sum())] for g in range(6)],
            "brier": round(float(np.mean((chance - seen) ** 2)), 4), "brier_moyenne": round(float(np.mean((event[~new].mean() - seen) ** 2)), 4)}


def trees(x, y, new):
    """Cours 7 : erreur selon le nombre d'arbres, pour des arbres prudents puis pressés."""
    numbers = [1, 2, 5, 10, 20, 40, 80, 150, 300, 600, 1200]
    out = {"nombre": numbers, "ridge": round(rmse(fc.ridge_predict(ridge(x[~new], y[~new], 10), x[new]) - y[new]), 2)}
    for name, step in (("prudent", 0.05), ("presse", 0.5)):
        model = lightgbm.train({**TREE, "learning_rate": step}, lightgbm.Dataset(x[~new], y[~new]), numbers[-1])
        out[name] = {k: [round(rmse(model.predict(x[g], num_iteration=n) - y[g]), 2) for n in numbers] for k, g in (("passe", ~new), ("nouveau", new))}
    return out


def network(x, y, new, size=32, epochs=60, rate=0.002):
    """Cours 8 : un réseau à une couche écrit avec NumPy. Erreur après chaque passage sur les données."""
    draw = np.random.default_rng(0)
    mean, scale, middle, spread = x[~new].mean(axis=0), x[~new].std(axis=0), y[~new].mean(), y[~new].std()
    z, target = (x - mean) / scale, (y - middle) / spread
    a, b = draw.normal(0, 1 / np.sqrt(x.shape[1]), (x.shape[1], size)), np.zeros(size)
    c, d = draw.normal(0, 1 / np.sqrt(size), size), 0.0
    weights, speed, square, count = [a, b, c, np.array(d)], [0, 0, 0, 0], [0, 0, 0, 0], 0
    errors, old = [], np.flatnonzero(~new)

    def output(rows):
        hidden = np.maximum(0, z[rows] @ weights[0] + weights[1])
        return hidden, hidden @ weights[2] + weights[3]

    def score():
        errors.append([round(rmse((output(g)[1] - target[g]) * spread), 2) for g in (~new, new)])

    score()
    for _ in range(epochs):
        for rows in np.array_split(draw.permutation(old), len(old) // 256):
            hidden, guess = output(rows)
            gap = 2 * (guess - target[rows]) / len(rows)
            back = np.outer(gap, weights[2]) * (hidden > 0)
            slopes = [z[rows].T @ back, back.sum(axis=0), hidden.T @ gap, gap.sum()]
            count += 1
            for i, slope in enumerate(slopes):  # Adam : un pas adapté à chaque poids
                speed[i] = 0.9 * speed[i] + 0.1 * slope
                square[i] = 0.999 * square[i] + 0.001 * slope ** 2
                weights[i] = weights[i] - rate * (speed[i] / (1 - 0.9 ** count)) / (np.sqrt(square[i] / (1 - 0.999 ** count)) + 1e-8)
        score()
    return {"passe": [e[0] for e in errors], "nouveau": [e[1] for e in errors], "poids": int(sum(np.size(w) for w in weights))}


def replay(name):
    """Une version rejouée sur 2026, rangée par départ et échéance."""
    frame = pd.read_csv(fc.OUT / name / "rejeu-2026.csv.gz", parse_dates=["emission"])
    return frame.set_index(["emission", "echeance"])


def mix(hourly):
    """Cours 9 : moyenne de deux versions, selon la part de chacune (température, 0 à 24 h, juillet à décembre)."""
    both = pd.concat({"a": replay("v1-2-1")["Temperature"], "b": replay("v1-3-1")["Temperature"]}, axis=1).dropna()
    both = both[both.index.get_level_values(0) >= "2026-07"]
    times = both.index.get_level_values(0) + pd.to_timedelta(both.index.get_level_values(1), unit="h")
    seen = hourly["T"].reindex(times).to_numpy()
    a, b = both["a"].to_numpy() - seen, both["b"].to_numpy() - seen
    good = ~np.isnan(a + b)
    return {"part": list(range(0, 101, 10)), "rmse": [round(rmse((1 - p) * a + p * b), 3) for p in np.arange(11) / 10],
            "correlation": round(float(np.corrcoef(a[good], b[good])[0, 1]), 2)}


def spread(hourly):
    """Cours 10 : largeur des scénarios. Part des observations dans la fourchette, et CRPS (V1.3.2, température)."""
    frame = replay("v1-3-2")["Temperature"].unstack()
    seen = np.column_stack([hourly["T"].reindex(frame.index + pd.Timedelta(hours=h)) for h in frame.columns])
    error = seen - frame.to_numpy()
    factors, rows, kept = np.arange(4, 21) / 10, [], frame.index >= "2026-07"
    hours = frame.index.hour.to_numpy()
    cases = []
    for i in np.flatnonzero(kept):
        days = (frame.index[i] - frame.index) / pd.Timedelta(days=1)
        near = np.abs((hours - hours[i] + 12) % 24 - 12) <= 6
        past = error[(days >= 1.05) & (days <= 60) & near]
        if len(past) >= 60:
            cases.append((np.nanquantile(past, (np.arange(25) + 0.5) / 25, axis=0).T, error[i]))
    draws, truth = np.array([c[0] for c in cases]), np.array([c[1] for c in cases])
    middle, good = draws.mean(axis=2, keepdims=True), ~np.isnan(truth)
    for factor in factors:
        members = middle + factor * (draws - middle)
        low, high = np.percentile(members, [10, 90], axis=2)
        rows.append([round(100 * float(((low <= truth) & (truth <= high))[good].mean())), round(float(membres.crps(members[good], truth[good]).mean()), 3)])
    return {"facteur": factors.round(1).tolist(), "dans": [r[0] for r in rows], "crps": [r[1] for r in rows], "departs": len(cases)}


def luck(hourly):
    """Cours 11 : gain de la V1.3.2 sur la V1.2.2, recalculé sur des semaines tirées au sort."""
    both = pd.concat({"a": replay("v1-2-1"), "b": replay("v1-3-2")}, axis=1)
    both = both[both.index.get_level_values(0) >= "2026-07"]
    start = both.index.get_level_values(0)
    times, weeks = start + pd.to_timedelta(both.index.get_level_values(1), unit="h"), (start - start.min()).days.to_numpy() // 7
    out, draw = {}, np.random.default_rng(0)
    picks = draw.integers(0, weeks.max() + 1, (1000, weeks.max() + 1))
    for column, key in (("Temperature", "T"), ("Humidity", "H")):
        seen = hourly[key].reindex(times).to_numpy()
        a, b = [np.square(both[v][column].to_numpy() - seen) for v in "ab"]
        good = ~np.isnan(a + b)
        sums = [np.bincount(weeks[good], e[good], weeks.max() + 1) for e in (a, b)]
        gains = 100 * (1 - np.sqrt(sums[1][picks].sum(axis=1) / sums[0][picks].sum(axis=1)))
        counts, edges = np.histogram(gains, bins=np.arange(-8, 20))
        out[column] = {"gain": round(100 * (1 - float(np.sqrt(sums[1].sum() / sums[0].sum()))), 1), "bornes": [round(float(v), 1) for v in np.percentile(gains, [2.5, 97.5])],
                       "tirages": counts.tolist(), "debut": int(edges[0])}
    return out


def main():
    """Calcule tous les exemples et les enregistre."""
    hourly = fc.load_hourly().loc[:"2026-12-31 23:00"]
    x, y, times = table(hourly)
    new = np.asarray(times >= "2026")
    out = {"droite": line(hourly), "ridge": penalties(x, y, new), "fuite": leak(x, y, new), "pluie": rain(hourly), "arbres": trees(x, y, new),
           "reseau": network(x, y, new), "melange": mix(hourly), "largeur": spread(hourly), "hasard": luck(hourly),
           "persistance": round(rmse(hourly["T"].shift(-LEAD)[lambda s: s.index >= "2026"] - hourly["T"][lambda s: s.index >= "2026"]), 2),
           "exemples": {"appris": int((~new).sum()), "verifies": int(new.sum())}}
    (fc.DATA / "cours.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return out


if __name__ == "__main__":
    for name, value in main().items():
        print(name, json.dumps(value, ensure_ascii=False)[:900])
