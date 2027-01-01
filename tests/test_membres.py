"""25 scénarios de la V1.1.7. Lancer : python -m unittest tests.test_membres"""
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import membres_v117 as membres  # noqa: E402


class Members(unittest.TestCase):
    def setUp(self):
        noise = np.random.default_rng(2)
        amounts = noise.choice([0, 0.3, 2, 9], 400)
        self.table = np.zeros((400, 25))
        self.table[:, 5] = amounts
        self.before = np.sort(noise.random((400, 3)), axis=1)[:, ::-1]
        self.days = np.arange(400) // 2

    def rain(self, chance, allowed=None):
        allowed = np.ones(400, bool) if allowed is None else allowed
        return membres.rain_members(np.array(chance), self.before, self.table, self.table[:, :24].sum(axis=1), allowed, self.days)

    def test_la_pluie_suit_les_risques(self):
        totals = self.rain([0.6, 0.4, 0.12])[:24].sum(axis=0)
        self.assertEqual([int((totals >= limit - 1e-6).sum()) for limit in (0.1, 1, 5)], [15, 10, 3])
        self.assertEqual(self.rain([0, 0, 0]).sum(), 0)

    def test_heures_interdites(self):
        self.table[200:] *= 10  # le futur : reconnaissable à ses totaux
        self.assertLess(self.rain([1, 1, 1], np.arange(400) < 200).sum(axis=0).max(), 10)
        self.assertIsNone(self.rain([1, 1, 1], np.arange(400) < 20))  # trop peu d'exemples

    def test_erreurs_du_futur_ignorees(self):
        emission = pd.Timestamp("2026-12-01 06:00")
        emissions = pd.date_range("2026-09-01", "2026-12-20", freq="3h")
        noise = np.random.default_rng(1)
        errors = {column: noise.normal(0, 1, (len(emissions), 25)) for column in membres.fc.SCENARIO_COLUMNS}
        group = pd.DataFrame({column: np.full(25, 50.0) for column in errors})
        fallen = np.zeros(len(emissions))
        first = membres.all_members(group, emission, emissions, errors, None, fallen)
        late = emissions > emission - pd.Timedelta(hours=25)
        second = membres.all_members(group, emission, emissions, {column: np.where(late[:, None], 99, values) for column, values in errors.items()}, None, fallen)
        self.assertEqual(set(first), set(errors))
        for column in first:
            np.testing.assert_allclose(first[column], second[column])
        self.assertTrue((first["GustStrength"] >= first["WindStrength"]).all())

    def test_erreur_de_l_ensemble(self):
        self.assertAlmostEqual(membres.crps(np.full((1, 25), 3.0), np.array([5.0]))[0], 2)
        self.assertAlmostEqual(membres.crps(np.array([[0.0, 2.0]]), np.array([1.0]))[0], 0.5)


if __name__ == "__main__":
    unittest.main()
