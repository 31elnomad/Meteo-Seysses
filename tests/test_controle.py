"""Contrôle des capteurs : pannes simulées sur une station inventée. Lancer : python -m unittest tests.test_controle"""
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import controle  # noqa: E402

LAST = pd.Timestamp("2026-06-30")
BREAK = LAST - pd.Timedelta(days=13)


def weather():
    """Station et deux modèles sur 160 jours : même temps, avec de petites erreurs différentes."""
    rng = np.random.default_rng(1)
    index = pd.date_range(LAST - pd.Timedelta(days=159), LAST + pd.Timedelta(hours=23), freq="h")
    n = len(index)
    slow = pd.Series(rng.normal(size=n)).rolling(48, min_periods=1).mean().to_numpy() * 7
    base = {"T": 15 + 5 * slow + 5 * np.sin(np.arange(n) * np.pi / 12), "H": 65 - 12 * slow, "P": 1015 + 6 * slow,
            "W": 14 + 5 * slow, "G": 24 + 8 * slow, "R": np.where(rng.random(n) < 0.06, 1.0, 0.0), "D": 280 + 30 * slow}
    noise = {"T": 0.8, "H": 4, "P": 0.3, "W": 2, "G": 3, "R": 0, "D": 10}
    models = [pd.DataFrame({k: v + rng.normal(size=n) * noise[k] for k, v in base.items()}, index=index) for _ in range(2)]
    station = pd.DataFrame({k: v + rng.normal(size=n) * noise[k] for k, v in base.items()}, index=index)
    station["W"], station["G"] = 0.4 * station["W"] + 3, 0.6 * station["G"]  # station abritée : plus faible, mais liée
    station["seen"], station["low"] = 12, np.where(models[0]["W"] < 5, 6, 0)  # relevés à 0 ou 1 km/h par temps calme
    angle = np.radians(station.pop("D"))
    station["U"], station["V"] = station["W"] * np.sin(angle), station["W"] * np.cos(angle)
    return station, models


class Controle(unittest.TestCase):
    def states(self, change=None, start=BREAK, model_change=None):
        station, models = weather()
        if change:
            change(station, station.index >= start)
        if model_change:
            model_change(models[0], models[0].index >= start)
        return {s["cle"]: s for s in controle.check(station, models, LAST, shown=20)[0]}

    def alerts(self, **options):
        return {key: s["etat"] for key, s in self.states(**options).items() if s["etat"] != "ok" and key != "S"}  # pas d'air saturé dans ce temps inventé

    def test_station_saine(self):
        self.assertEqual(self.alerts(), {})

    def test_ruptures(self):
        for key, step in {"T": 2, "H": -9, "P": 2, "W": 4, "G": -9}.items():
            def change(table, after, key=key, step=step):
                table.loc[after, key] += step
            with self.subTest(key):
                found = self.states(change=change)
                self.assertEqual(found[key]["etat"], "rupture")
                self.assertAlmostEqual(found[key]["ecart"], step, delta=1)
                self.assertIn("de plus" if step > 0 else "de moins", found[key]["texte"])

    def test_jour_de_la_rupture(self):
        station, models = weather()
        station.loc[station.index >= BREAK, "T"] += 3
        _, episodes = controle.check(station, models, LAST, shown=20)
        self.assertEqual({(e["cle"], e["etat"]) for e in episodes}, {(key, "rupture") for key in "TAN"})
        self.assertLessEqual(abs(pd.Timestamp(episodes[0]["rupture"]) - BREAK), pd.Timedelta(days=1))

    def test_episodes_gardes_et_prolonges(self):
        old = [{"cle": "T", "etat": "rupture", "debut": "2025-01-01", "fin": "2025-01-10", "rupture": "2024-12-25"},
               {"cle": "W", "etat": "accord", "debut": "2026-01-01", "fin": "2026-06-01"}]
        new = [{"cle": "W", "etat": "accord", "debut": "2026-05-01", "fin": "2026-06-02"},
               {"cle": "G", "etat": "accord", "debut": "2026-05-20", "fin": "2026-06-02"}]
        found = controle.merge(old, new, pd.Timestamp("2026-05-01"))
        self.assertEqual(found, [old[0], {**old[1], "fin": "2026-06-02"}, new[1]])

    def test_abri_qui_chauffe_l_apres_midi(self):
        def change(table, after):
            table.loc[after & (table.index.hour >= 13) & (table.index.hour < 18), "T"] += 1.5
        self.assertEqual(self.alerts(change=change), {"A": "rupture"})  # invisible en moyenne sur 24 h

    def test_vent_qui_ne_descend_plus(self):
        def change(table, after):
            table.loc[after, "low"] = 0
        self.assertEqual(self.alerts(change=change, start=LAST - pd.Timedelta(days=40)), {"C": "plancher"})

    def test_humidite_qui_plafonne(self):
        station, models = weather()
        for model in models:
            model.loc[model.index.hour < 6, "H"] = 99.0  # nuits saturées
        station.loc[station.index.hour < 6, "H"] = 93.0
        state = lambda: {s["cle"]: s["etat"] for s in controle.check(station, models, LAST, shown=5)[0]}["S"]
        self.assertEqual(state(), "ok")
        station.loc[station.index.hour < 6, "H"] = 82.0
        self.assertEqual(state(), "plafond")

    def test_vent_par_direction(self):
        station, models = weather()
        models[0]["D"] = 90.0  # vent d'est selon AROME
        found = controle.by_direction(station, models[0], LAST, {"2025-12": "gardé"})
        self.assertEqual(found["2025-12"], "gardé")
        hours, wind, model_wind, *_ = found["2026-05"][2]
        self.assertGreater(hours, 500)
        self.assertEqual(sum(row[0] for row in found["2026-05"]), hours)  # tout est à l'est
        self.assertLess(wind, model_wind)

    def test_suivi_mensuel(self):
        station, models = weather()
        found = controle.follow(station, models, LAST, {"T": [["2025-12", 9, 9, 9], ["2026-05", 9, 9, 9]]})
        self.assertEqual(found["T"][0], ["2025-12", 9, 9, 9])  # mois ancien gardé
        month = {row[0]: row for row in found["T"]}["2026-05"]  # mois récent recalculé
        self.assertLess(abs(month[1]), 0.3)
        self.assertGreater(month[3], 0.9)

    def test_capteur_bloque(self):
        def change(table, after):
            table.loc[after, "P"] = 1015.0
        self.assertIn(self.alerts(change=change, start=LAST - pd.Timedelta(days=40)).get("P"), ("rupture", "accord"))

    def test_vent_qui_ne_suit_plus(self):
        def change(table, after):
            table.loc[after, "W"] = 5 + np.random.default_rng(2).normal(size=after.sum())
        self.assertEqual(self.states(change=change, start=LAST - pd.Timedelta(days=60))["W"]["etat"], "accord")

    def test_girouette_tournee(self):
        def change(table, after):
            table.loc[after, "U"], table.loc[after, "V"] = table["V"][after], -table["U"][after]
        self.assertEqual(self.alerts(change=change), {"D": "rupture"})

    def test_pluviometre_bouche(self):
        def change(table, after):
            table.loc[after, "R"] = 0
        found = self.states(change=change, start=LAST - pd.Timedelta(days=40))
        self.assertEqual(found["R"]["etat"], "rupture")
        self.assertIn("0 mm mesurés", found["R"]["texte"])

    def test_erreur_d_un_seul_modele(self):
        def change(table, after):
            table.loc[after, "T"] += 5
        self.assertEqual(self.alerts(model_change=change), {})

    def test_station_muette(self):
        def change(table, after):
            table.loc[after, "T"] = np.nan
        self.assertEqual(self.alerts(change=change), {"T": "inconnu", "A": "inconnu", "N": "inconnu"})


if __name__ == "__main__":
    unittest.main()
