"""25 scénarios de la V1.3.1. Lancer : python -m unittest tests.test_membres_v131"""
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import forecast as fc  # noqa: E402
import forecast_v131 as v131  # noqa: E402
import membres_v131 as membres  # noqa: E402
from tests.test_v131 import reports, station  # noqa: E402


class Members(unittest.TestCase):
    def setUp(self):
        draw = np.random.default_rng(1)
        self.issue = pd.Timestamp("2026-12-01 06:00")
        self.emissions = pd.date_range("2026-09-01", "2026-12-20", freq="6h")
        self.errors = {column: draw.normal(0, 1, (len(self.emissions), fc.POINTS)) for column in [*fc.SCENARIO_COLUMNS, membres.CLOUD]}
        self.group = pd.DataFrame({column: np.full(fc.POINTS, 50.0) for column in fc.SCENARIO_COLUMNS} | {membres.CLOUD: np.full(fc.POINTS, 2.0)})
        self.rain = np.zeros((fc.POINTS, fc.SCENARIOS))
        self.rain[5:8, 15:] = 0.4
        self.fallen = draw.random(len(self.emissions))

    def members(self, errors=None):
        return membres.members_of(self.group, self.issue, (self.emissions, errors or self.errors, self.fallen), self.rain)

    def test_no_rain_under_clear_sky(self):
        found = self.members()
        self.assertEqual(len(found), membres.FULL)
        wet = found["Rain"] >= 0.1
        self.assertEqual(wet.sum(), 30)
        self.assertTrue((found[membres.CLOUD][wet] >= 6).all() and (found[membres.CLOUD][~wet] < 6).all())
        self.assertTrue(((found[membres.CLOUD] >= 0) & (found[membres.CLOUD] <= 8)).all())

    def test_future_errors_ignored(self):
        late = self.emissions > self.issue - pd.Timedelta(hours=fc.POINTS)
        other = self.members({column: np.where(late[:, None], 99, values) for column, values in self.errors.items()})
        for column, values in self.members().items():
            np.testing.assert_allclose(values, other[column])

    def test_rain_follows_risks(self):
        """Le nombre de scénarios pluvieux suit les risques, et aucune pluie future ne sert."""
        hourly = station()
        issue = hourly.index[-30].floor("D")
        before = np.sort(np.random.default_rng(3).random((len(hourly), 3)), axis=1)[:, ::-1]
        hourly["R"] = np.where(hourly.index.dayofyear % 3 == 0, 0.5, 0)
        hourly.loc[hourly.index >= issue, "R"] = 50
        rain = membres.rain_of(np.array([0.4, 0.4, 0.4]), before, hourly, issue)
        self.assertEqual(int((rain[:fc.HORIZON].sum(axis=0) >= 5).sum()), 10)
        self.assertLess(rain.max(), 50)

    def test_day_chances(self):
        hourly = station()
        table = v131.messages([reports(hourly)])
        model = v131.learn(hourly, table)
        chance = v131.day_chances(model, hourly, table, pd.Timestamp("2026-12-20 12:00"))
        self.assertEqual(chance.shape, (3,))
        self.assertTrue((np.diff(chance) <= 0).all() and (chance >= 0).all() and (chance <= 1).all())
        self.assertEqual(len(model["before"]), len(hourly))


if __name__ == "__main__":
    unittest.main()
