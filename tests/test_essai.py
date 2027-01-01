"""Essai V1.1.1 : soleil et banc d'essai. Lancer : python -m unittest tests.test_essai"""
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import essai_v12 as essai  # noqa: E402
import forecast as fc  # noqa: E402


class Essai(unittest.TestCase):
    def test_lever_et_coucher(self):
        # Toulouse : vers 6 h 13 et 21 h 39 le 21 juin, vers 8 h 24 et 17 h 21 le 21 décembre
        rise, fall, length, height = essai.sun(pd.DatetimeIndex(["2026-06-21 12:00", "2026-12-21 12:00", "2026-12-21 02:00"]))
        np.testing.assert_allclose(rise[:2], [6.2, 8.4], atol=0.1)
        np.testing.assert_allclose(fall[:2], [21.65, 17.35], atol=0.1)
        np.testing.assert_allclose(length, fall - rise)
        self.assertEqual(height[2], 0)

    def test_meme_prevision_que_la_v11(self):
        index = pd.date_range("2025-11-01", "2026-01-20 23:00", freq="h")
        noise = np.random.default_rng(1)
        hourly = pd.DataFrame({key: 10 + np.cumsum(noise.normal(0, 0.3, len(index))) for key in "TPWGUV"}, index=index)
        hourly["H"], hourly["R"] = 60 + noise.normal(0, 5, len(index)), noise.exponential(0.1, len(index))
        issue = pd.Timestamp("2026-01-15 06:00")
        expected = fc.forecast(hourly, fc.base_features(hourly), issue, points=3)
        for lead in (0, 2):
            found = essai.run_lead((hourly, fc.base_features(hourly), pd.DatetimeIndex([pd.Timestamp("2026-01-14 06:00"), issue]), lead))["v11"].iloc[1]
            for column in fc.SCORED:
                self.assertAlmostEqual(found[column], expected.iloc[lead][column], delta=0.11 if column != fc.WIND_ANGLE else 1)

    def test_regression_logistique(self):
        noise = np.random.default_rng(2)
        x = noise.normal(size=(20000, 2))
        rain = noise.random(20000) < 1 / (1 + np.exp(-(-2 + 1.5 * x[:, 0])))
        weights = essai.logistic(x, rain.astype(float), 1)
        np.testing.assert_allclose(weights, [-2, 1.5, 0], atol=0.1)

    def test_pluie_au_bon_moment(self):
        # une pluie trouvée, une fausse alerte, une manquée
        self.assertEqual(essai.detection(np.array([0.2, 0.1, 0, 0]), np.array([1.0, 0, 0.1, 0])), [50, 50, 33.3])
        self.assertEqual(essai.detection(np.zeros(3), np.zeros(3)), [None, None, None])

    def test_taux_d_occurrence(self):
        temperature = np.array([[-1.0] * 5 + [6.0] * 20, [30.0] * 25])
        rain = np.array([[0.101] * 10 + [0.0] * 15, [0.0] * 24 + [9.0]])
        found = essai.frequencies(temperature, rain)
        self.assertEqual(found["heure_t"], [10, 10, 50, 50, 50, 0])
        self.assertEqual(found["tmin"], [50, 50, 50])
        self.assertEqual(found["heure_pluie"], [22, 2, 2, 2, 2])
        self.assertEqual(found["cumul"], [50, 50, 0, 0])  # la 25e heure ne compte pas dans le cumul sur 24 h
        self.assertEqual(found["tranches"], [10, 0, 40, 0, 0, 0, 0, 50, 0])


if __name__ == "__main__":
    unittest.main()
