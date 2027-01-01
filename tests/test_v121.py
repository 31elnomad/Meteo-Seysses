"""V1.2.1 : moyenne de trois méthodes. Lancer : python -m unittest tests.test_v121 (sans lightgbm ni torch)"""
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import essai_v121 as v121  # noqa: E402


class OtherMethod(unittest.TestCase):
    def setUp(self):
        index = pd.date_range("2026-01-01", periods=700, freq="h")
        noise = np.random.default_rng(3)
        self.hourly = pd.DataFrame({key: 10 + np.cumsum(noise.normal(0, 0.3, len(index))) for key in "TPWGUV"}, index=index)
        self.hourly["H"], self.hourly["R"] = 60 + noise.normal(0, 5, len(index)), np.where(noise.random(len(index)) < 0.1, 1.0, 0)

    def test_variables_sans_le_futur(self):
        last = 600  # dernière heure connue
        changed = self.hourly.copy()
        changed.iloc[last + 1:] = 99.0
        position = np.array([last])
        tables = [(v121.rows(hourly, v121.state(hourly), position, "T"), v121.sequence(hourly, v121.state(hourly), position)) for hourly in (self.hourly, changed)]
        np.testing.assert_allclose(tables[0][0][0], tables[1][0][0])  # arbre
        np.testing.assert_allclose(tables[0][1], tables[1][1])  # réseau
        self.assertEqual(list(tables[0][0][3][[0, 24]]), [last + 1, last + 25])

    def test_correction_sur_les_previsions_terminees(self):
        issues = pd.date_range("2026-03-01", periods=400, freq="3h")
        predicted = np.zeros((400, 25))
        observed = np.full((400, 25), 2.0)
        found = v121.corrected(predicted, observed, issues, 30, 5, 12)
        self.assertTrue((found[:20] == 0).all())  # pas assez de prévisions passées
        self.assertTrue(1.5 < found[-1, 0] < 2)
        observed[-8:] = 99  # ces prévisions ne sont pas terminées au dernier départ
        np.testing.assert_allclose(v121.corrected(predicted, observed, issues, 30, 5, 12)[-1], found[-1])

    def test_fortes_chaleurs(self):
        ridge = np.array([[20.0, 25], [20, 29.5], [20, 33]])
        np.testing.assert_allclose(v121.hot_days(ridge, ridge - 2), [[18, 23], [19, 28.5], [20, 33]])

    def test_moyenne_de_directions(self):
        self.assertAlmostEqual(np.cos(np.radians(v121.mean_direction([350], [10])[0])), 1)
        self.assertAlmostEqual(v121.mean_direction([90], [180])[0], 135)

    def test_pluie_par_dix_minutes(self):
        table = pd.DataFrame({key: 1.0 for key in "THPWG"}, index=pd.date_range("2026-01-01", periods=36, freq="10min")).assign(R=0.0)
        table.iloc[17, 5] = 0.4  # 2 h 50 : dernière tranche de 2 h
        found = v121.recent(table)
        self.assertGreater(found.loc["2026-01-01 02:00", "pluie-0"], 0)
        self.assertEqual(found.loc["2026-01-01 01:00", "pluie-0"], 0)


if __name__ == "__main__":
    unittest.main()
