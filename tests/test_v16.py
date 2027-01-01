"""V1.1.7 : risque de pluie sur 24 h. Lancer : python -m unittest tests.test_v16"""
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import forecast_v16 as v16  # noqa: E402


class RainRisks(unittest.TestCase):
    def setUp(self):
        index = pd.date_range("2026-08-01", "2027-01-03 23:00", freq="h")
        noise = np.random.default_rng(4)
        self.hourly = pd.DataFrame({key: 10 + np.cumsum(noise.normal(0, 0.3, len(index))) for key in "TPWGUV"}, index=index)
        self.hourly["H"], self.hourly["R"] = 60 + noise.normal(0, 5, len(index)), np.where(noise.random(len(index)) < 0.03, 2.0, 0)

    def test_n_utilise_pas_le_futur_et_reste_ordonne(self):
        issue = pd.Timestamp("2027-01-02 06:00")
        changed = self.hourly.copy()
        changed.loc[changed.index >= issue] = 99.0
        first, second = v16.forecast(self.hourly, issue), v16.forecast(changed, issue)
        np.testing.assert_allclose(first, second)
        self.assertTrue(1 >= first[0] >= first[1] >= first[2] >= 0)
        # et dans un rejeu, les relevés d'après l'émission n'entrent pas dans l'apprentissage
        issues = pd.DatetimeIndex([issue])
        for table in (self.hourly, changed):
            np.testing.assert_allclose(v16.risks(table, v16.fc.base_features(table), issues)[0], first)

    def test_total_des_24_heures(self):
        issue = pd.Timestamp("2026-10-01 06:00")
        self.hourly["R"] = 0.0
        self.hourly.loc[issue - pd.Timedelta(hours=1), "R"] = 50  # avant : ne compte pas
        self.hourly.loc[issue, "R"] = 1
        self.hourly.loc[issue + pd.Timedelta(hours=23), "R"] = 2
        self.hourly.loc[issue + pd.Timedelta(hours=24), "R"] = 70  # après : ne compte pas
        self.assertAlmostEqual(v16.totals_after(self.hourly, pd.DatetimeIndex([issue]))[0], 3)

    def test_verification(self):
        result = v16.verify([1, 0, 0.5, 0.5], [1, 0, 1, 0])
        self.assertEqual((result["brier"], result["annonce"], result["observe"]), (0.125, 50, 50))

    def test_comparaison(self):
        result = v16.paired([1, 0], [0.5, 0], [0, 0])
        self.assertEqual((result["brier"], result["gain"]), ([0.5, 0.125], 75))


if __name__ == "__main__":
    unittest.main()
