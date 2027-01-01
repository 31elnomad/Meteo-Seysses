"""V1.2.2 : quantité de pluie sur 24 h. Lancer : python -m unittest tests.test_v122"""
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import essai_v122 as v122  # noqa: E402


class RainAmount(unittest.TestCase):
    def test_parts_et_quantites(self):
        np.testing.assert_allclose(v122.shares([[0.6, 0.4, 0.15]]), [[0.4, 0.2, 0.25, 0.15]])
        total = np.array([0, 0, 0.1, 0.5, 1, 3, 5, 15])
        np.testing.assert_allclose(v122.typical(total), [0, 0.3, 2, 10])

    def test_sec_sous_la_limite(self):
        before = np.column_stack([np.linspace(0, 1, 101)] * 3)
        total = np.where(np.arange(101) < 60, 0.0, 5.0)  # six jours sur dix sont secs
        total[60:80] = np.tile([0.5, 2.0], 10)
        final, raw = v122.amounts(np.array([[0.3, 0.1, 0.05], [0.9, 0.7, 0.4]]), before, total)
        self.assertEqual(final[0], 0)
        self.assertGreater(raw[0], 0)
        self.assertEqual(final[1], raw[1])

    def test_repartition(self):
        chance = [60, 30, *[5] * 22, 30]
        hours = v122.spread(1.3, chance)
        self.assertAlmostEqual(hours[:24].sum(), 1.3)
        self.assertTrue(hours[0] > hours[1] > hours[2] and abs(hours[24] - hours[1]) < 0.011)
        self.assertEqual(v122.spread(0.0, chance).sum(), 0)

    def test_n_utilise_pas_le_futur(self):
        index = pd.date_range("2026-08-01", "2027-01-05 23:00", freq="h")
        noise = np.random.default_rng(4)
        hourly = pd.DataFrame({key: 10 + np.cumsum(noise.normal(0, 0.3, len(index))) for key in "TPWGUV"}, index=index)
        hourly["H"], hourly["R"] = 60 + noise.normal(0, 5, len(index)), np.where(noise.random(len(index)) < 0.04, noise.choice([0.2, 1.0, 6.0], len(index)), 0)
        issues = pd.DatetimeIndex(["2027-01-02 06:00"])
        changed = hourly.copy()
        changed.loc[changed.index >= issues[0]] = 99.0
        for first, second in zip(v122.replay(hourly, issues), v122.replay(changed, issues)):
            np.testing.assert_allclose(first, second)
        np.testing.assert_allclose(v122.live(hourly, issues[0], [10] * 25), v122.live(changed, issues[0], [10] * 25))


if __name__ == "__main__":
    unittest.main()
