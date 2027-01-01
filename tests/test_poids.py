"""Poids de la page Méthode. Lancer : python -m unittest tests.test_poids"""
import re
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import forecast as fc  # noqa: E402
import poids  # noqa: E402


class Weights(unittest.TestCase):
    def test_les_poids_redonnent_la_prevision(self):
        index, noise = pd.date_range("2025-01-01", periods=1500, freq="h"), np.random.default_rng(1)
        hourly = pd.DataFrame({key: 10 + np.cumsum(noise.normal(0, 0.3, len(index))) for key in "TPWGUV"}, index=index)
        hourly["H"], hourly["R"] = 60 + noise.normal(0, 5, len(index)), np.where(noise.random(len(index)) < 0.1, 1.0, 0)
        issue, features = index[-1] + pd.Timedelta(hours=1), fc.base_features(hourly)
        table = fc.forecast(hourly, features, issue, points=3)
        found, _, now, moved = poids.lead_weights(hourly, features, issue, 2)
        base, weights = found["v11"]["Temperature"]
        self.assertAlmostEqual(base + now[:22] @ weights, table["Temperature"][2], delta=0.06)
        self.assertEqual(len(moved["v116"]["Humidity"]), len(poids.GROUPS))
        self.assertEqual((len(poids.NAMES), len(poids.FAMILIES)), (28, 28))

    def test_chaque_mot_mene_a_une_explication(self):
        targets = set(re.findall(r'"(m-[a-z-]+)"', (ROOT / "pages/lexique.js").read_text()))
        known = set(re.findall(r'id="(m-[a-z-]+)"', (ROOT / "pages/methode.html").read_text()))
        self.assertTrue(targets)
        self.assertEqual(targets - known, set())


if __name__ == "__main__":
    unittest.main()
