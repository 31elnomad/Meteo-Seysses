"""PI V1.1.1. Lancer : python -m unittest tests.test_pi"""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import forecast as fc  # noqa: E402
import pi_station as pi  # noqa: E402


def station(days=40):
    """Relevés inventés, toutes les 5 min."""
    time = pd.date_range("2026-01-01 00:02", periods=days * 288, freq="5min", tz="UTC")
    day, noise = 2 * np.pi * np.arange(len(time)) / 288, np.random.default_rng(0).normal(size=(4, len(time)))
    return pd.DataFrame({"time": time, "Temperature": 10 + 5 * np.sin(day) + noise[0] / 5, "Humidity": 70 - 10 * np.sin(day) + noise[1], "Pressure": 1015 + np.sin(day / 5) + noise[2] / 10,
                         "WindStrength": 6 + abs(noise[3]), "GustStrength": 12 + abs(noise[3]), "Rain": (noise[0] > 2) * 0.1, fc.WIND_ANGLE: "O"})


class Pi(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = station()
        cls.table = pi.quarters(cls.raw)
        cls.now = pd.Timestamp("2026-02-09 12:20", tz="UTC")
        cls.issue = cls.now.floor("h")

    def test_quarters(self):
        raw = self.raw.iloc[:6].assign(Rain=[0.1, 0.2, 0.3, 1, 0, 0], GustStrength=[5, 9, 7, 1, 1, 30], Temperature=[1, 2, 3, 4, 5, 6])
        table = pi.quarters(raw)  # 0 h 02, 07, 12 -> 0 h 15 ; 0 h 17, 22, 27 -> 0 h 30
        self.assertEqual([str(t)[11:16] for t in table.index], ["00:15", "00:30"])
        np.testing.assert_allclose(table[["R", "G", "T"]], [[0.6, 9, 2], [1, 30, 5]])
        self.assertAlmostEqual(table["U"].iloc[0] / table["W"].iloc[0], -1)  # vent d'ouest

    def test_no_future(self):
        later = self.table.copy()
        later.loc[later.index > self.issue] = 99.0
        one, two = (pi.forecast(t, pi.inputs(t), self.issue, self.now) for t in (self.table, later))
        pd.testing.assert_frame_equal(one, two)

    def test_forecast(self):
        out = pi.forecast(self.table, pi.inputs(self.table), self.issue, self.now)
        self.assertEqual(len(out), 25)
        self.assertEqual((out["depart"][0], out["heure"][0], out["heure"][24]), ("2026-02-09 12Z", "2026-02-09 13:00", "2026-02-09 19:00"))
        self.assertFalse(out.isna().any(axis=None))
        self.assertTrue((out["GustStrength"] >= out["WindStrength"]).all() and (out["Rain"] >= 0).all())
        truth = self.table["T"].reindex(pd.date_range(self.issue, periods=25, freq="15min")).to_numpy()
        self.assertLess(abs(out["Temperature"] - truth).max(), 1)

    def test_waits_for_the_last_quarter(self):
        table = self.table[self.table.index <= self.issue]
        self.assertIsNone(pi.forecast(table, pi.inputs(table), self.issue, self.now))

    def test_save_and_missing(self):
        out = pi.forecast(self.table, pi.inputs(self.table), self.issue, self.now)
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(pi, "OUT", Path(folder)):
            self.assertEqual(len(pi.missing(self.now)), 25)
            pi.save(out, self.issue)
            pi.save(out.assign(depart="2026-02-09 03Z"), self.issue)  # rattrapage : rangé avant
            self.assertEqual(len(pi.missing(self.now)), 23)
            self.assertEqual(list(pd.read_csv(pi.path_of(self.issue))["depart"].unique()), ["2026-02-09 03Z", "2026-02-09 12Z"])


if __name__ == "__main__":
    unittest.main()
