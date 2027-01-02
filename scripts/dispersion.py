"""Largeur des scénarios selon la situation : prévoit la taille de l'erreur d'une prévision V1.3.3, sans modèle météo.

Un petit arbre boosté (LightGBM) apprend, sur les prévisions terminées, la taille de l'erreur (sans son signe) à partir de ce qu'on sait au
départ : relevés, évolution de la pression, risque de pluie, nuages prévus, heure, saison et erreurs des 10 derniers jours.
Chaque erreur passée est ensuite agrandie ou réduite : erreur x taille prévue ce jour / taille prévue ce jour-là. Les scénarios
(membres_v133.py) sont construits comme avant, avec ces erreurs-là.
Réappris au début de chaque mois, sur les prévisions terminées avant. Température : rien n'est changé, l'essai sur 2026 n'y gagnait rien.
"""
import numpy as np
import pandas as pd

import essai_v121 as v121
import forecast as fc

HOUR, LEADS = v121.HOUR, fc.POINTS
COLUMNS = ("Humidity", "Pressure", "WindStrength", "GustStrength")
STATE = ("T", "H", "P", "W", "G", "D", "P-3", "P-6", "P-24", "P2", "T-3", "T-24", "H-3", "D-24", "R6", "R24", "R72", "sec", "Tmin24", "Tmax24", "Wm24", "Gmax24", "ecart")
TREES = {"objective": "gamma", "learning_rate": 0.03, "num_leaves": 6, "min_data_in_leaf": 600, "feature_fraction": 0.3, "bagging_fraction": 0.5, "bagging_freq": 1, "lambda_l2": 50, "verbosity": -1, "num_threads": 1, "seed": 0}
ROUNDS, FLOOR, RECENT = 120, 0.1, 10  # arbres ; part de l'erreur moyenne ajoutée pour éviter zéro ; jours d'erreurs récentes


class Sizes:
    """Tailles d'erreur prévues. `table` : toutes les prévisions, celle du jour comprise ; `past` : (émissions, erreurs, …) des prévisions terminées."""

    def __init__(self, table, hourly, past):
        self.past, self.models = past, {}
        wide = table.pivot(index="emission", columns="echeance")
        self.issues = pd.DatetimeIndex(wide.index)
        state, leads = v121.state(v121.regular(hourly)).reindex(self.issues - HOUR), np.arange(LEADS)
        across = lambda values: np.repeat(np.asarray(values, dtype=float)[:, None], LEADS, axis=1)
        clock, day = 2 * np.pi * (self.issues.hour.to_numpy()[:, None] + leads) / 24, 2 * np.pi * self.issues.dayofyear.to_numpy() / 366
        chance = wide["RainChance"].to_numpy(dtype=float)
        common = [across(state[name]) for name in STATE] + [across(state["T"] - state["D"]), across(np.sin(day)), across(np.cos(day)), np.sin(clock), np.cos(clock), np.sin(2 * clock), np.cos(2 * clock),
                                                            np.tile(leads.astype(float), (len(self.issues), 1)), chance, across(chance.max(axis=1)), wide["CloudOctas"].to_numpy(dtype=float)]
        for column in ("Temperature", *COLUMNS):
            values = wide[column].to_numpy(dtype=float)
            common.append(values - values[:, :1])
        self.inputs = {column: np.stack([*common, wide[column].to_numpy(dtype=float), across(self.recent(column))], axis=-1) for column in COLUMNS}

    def recent(self, column):
        """Erreur moyenne des prévisions terminées des derniers jours, à chaque départ."""
        emissions, errors = self.past[:2]
        with np.errstate(all="ignore"):
            mean = np.array([np.nanmean(row) if np.isfinite(row).any() else np.nan for row in np.abs(errors[column])])
        out = np.full(len(self.issues), np.nan)
        for i, issue in enumerate(self.issues):
            near = mean[(emissions <= issue - LEADS * HOUR) & (emissions >= issue - pd.Timedelta(days=RECENT))]
            near = near[~np.isnan(near)]
            out[i] = near.mean() if len(near) > 5 else np.nan
        return out

    def sizes(self, column, month):
        """Taille prévue à chaque départ et échéance, apprise sur les prévisions terminées avant le mois ; None s'il y en a trop peu."""
        if (column, month) not in self.models:
            emissions, errors = self.past[:2]
            known = np.flatnonzero((emissions <= month - LEADS * HOUR) & emissions.isin(self.issues))
            x, size = self.inputs[column], np.abs(errors[column][known])
            good = ~np.isnan(size)
            if len(known) < 200:
                self.models[column, month] = None
            else:
                import lightgbm as lgb
                seen = x[self.issues.get_indexer(emissions[known])]
                model = lgb.train(TREES, lgb.Dataset(seen[good], size[good] + FLOOR * size[good].mean()), ROUNDS)
                self.models[column, month] = model.predict(x.reshape(-1, x.shape[-1])).reshape(x.shape[:-1])
        return self.models[column, month]

    def width(self, issue, days=60):
        """Incertitude du jour par rapport à celle des derniers jours (médiane) : 1,4 = 40 % de plus que d'habitude."""
        month, here, out = issue.normalize().replace(day=1), self.issues.get_loc(issue), {}
        near = (self.issues < issue) & (self.issues >= issue - pd.Timedelta(days=days))
        for column in COLUMNS:
            sizes = self.sizes(column, month)
            if sizes is not None and near.sum() > 20:
                out[column] = round(float(sizes[here].mean() / np.median(sizes[near].mean(axis=1))), 2)
        return out

    def scaled(self, issue):
        """Les prévisions terminées, avec des erreurs à l'échelle de la situation du jour."""
        emissions, errors, *rest = self.past
        month, here, lines = issue.normalize().replace(day=1), self.issues.get_loc(issue), self.issues.get_indexer(emissions)
        out = dict(errors)
        for column in COLUMNS:
            sizes = self.sizes(column, month)
            if sizes is not None:
                out[column] = errors[column] * np.where(lines[:, None] >= 0, sizes[here] / sizes[lines], 1)
        return (emissions, out, *rest)
