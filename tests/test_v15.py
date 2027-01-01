"""V1.1.6 en parallèle de la V1.1.1. Lancer : python -m unittest tests.test_v15"""
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import forecast as fc  # noqa: E402
import forecast_v15 as v15  # noqa: E402


class ForecastV15(unittest.TestCase):
    def setUp(self):
        index = pd.date_range("2026-10-01", "2027-01-03 23:00", freq="h")
        noise = np.random.default_rng(3)
        self.hourly = pd.DataFrame({key: 10 + np.cumsum(noise.normal(0, 0.3, len(index))) for key in "TPWGUV"}, index=index)
        self.hourly["H"], self.hourly["R"] = 60 + noise.normal(0, 5, len(index)), np.where(noise.random(len(index)) < 0.2, 0.5, 0)
        self.points, fc.POINTS = fc.POINTS, 2  # deux échéances suffisent

    def tearDown(self):
        fc.POINTS = self.points

    def test_n_utilise_pas_le_futur(self):
        issue = pd.Timestamp("2027-01-02 06:00")
        changed = self.hourly.copy()
        changed.loc[changed.index >= issue] = 99.0
        first, second = v15.forecast(self.hourly, issue), v15.forecast(changed, issue)
        pd.testing.assert_frame_equal(first, second)
        self.assertTrue(first["RainChance"].between(0, 100).all())
        self.assertEqual(set(fc.SCORED) - set(first.columns), set())

    def test_pas_de_releve_juste_avant(self):
        issue = pd.Timestamp("2027-01-02 06:00")
        self.hourly.loc[issue - pd.Timedelta(hours=1)] = np.nan
        self.assertIsNone(v15.forecast(self.hourly, issue))


if __name__ == "__main__":
    unittest.main()
