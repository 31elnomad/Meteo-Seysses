"""PI V1.1.6 et PI V1.2.2. Lancer : python -m unittest tests.test_pi_doubles"""
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import pi_doubles as doubles  # noqa: E402
import pi_station as pi  # noqa: E402
from tests.test_pi import station  # noqa: E402


class Doubles(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        raw = station(45)
        raw.loc[raw.index % 1500 < 40, "Rain"] = 0.4  # quelques fortes pluies : il en faut pour apprendre le risque de 5 mm
        cls.table = pi.quarters(raw)
        cls.data = doubles.Data(cls.table)

    def test_soleil(self):
        rise, fall, day, height = doubles.sun(pd.DatetimeIndex(["2026-06-21 12:00", "2026-06-21 23:00"], tz="UTC"))
        self.assertTrue(15.2 < day[0] < 15.6 and 4 < rise[0] < 4.5 and 19.3 < fall[0] < 19.9)  # heures UTC
        self.assertAlmostEqual(height[0], np.sin(np.radians(69.9)), delta=0.01)
        self.assertEqual(height[1], 0)

    def test_cibles(self):
        line = 500
        when = self.data.index[line]
        self.assertEqual(self.data.target["T"][line, 0], self.table["T"][when + pi.STEP])
        self.assertEqual(self.data.target["R"][line, 23], self.table["R"][when + 24 * pi.STEP])

    def test_rien_du_futur(self):
        line = len(self.data.index) - 30
        when = self.data.index[line]
        later = self.table.copy()
        later.loc[later.index > when] = 50.0
        other = doubles.Data(later)
        np.testing.assert_array_equal(self.data.base[line], other.base[line])
        pd.testing.assert_series_equal(self.data.state.iloc[line], other.state.iloc[line])
        np.testing.assert_array_equal(doubles.sequence(self.data, np.array([line])), doubles.sequence(other, np.array([line])))
        np.testing.assert_array_equal(doubles.tree_rows(self.data, np.array([line]), "T")[0], doubles.tree_rows(other, np.array([line]), "T")[0])
        for step in (1, 24):
            one, two = (doubles.ridge_step((d, step, [(np.array([line]), line)])) for d in (self.data, other))
            self.assertEqual(one[0]["T"][line], two[0]["T"][line])
            self.assertEqual(one[2][line], two[2][line])
        self.assertEqual(doubles.rain_total(self.data, np.array([line]), line), doubles.rain_total(other, np.array([line]), line))

    def test_repartition_de_la_pluie(self):
        found = doubles.rain_spread(np.array([2.0, 0]), np.array([[0.1, 0.3], [0.5, 0.5]]))
        np.testing.assert_allclose(found, [[0.5, 1.5], [0, 0]])

    def test_modeles_enregistres(self):
        models = doubles.stored()
        self.assertEqual((sorted(models["arbres"]), len(models["pluie"]), len(models["reseaux"])), (sorted("THPWUVG"), doubles.NEAR, 8))
        line = np.array([len(self.data.index) - 30])
        found = doubles.net_predict(models["reseaux"], self.data, line)
        self.assertEqual(found["T"].shape, (1, 24))
        self.assertTrue(np.isfinite(found["T"]).all())

    def test_scores_sur_les_memes_valeurs(self):
        truth = {key: np.zeros((2, 24)) for key in pi.COLUMNS}
        one, two = ({key: np.full((2, 24), value) for key in pi.COLUMNS} for value in (1.0, 2.0))
        one["T"][0] = np.nan
        two["T"][0] = 99  # jamais compté : l'autre version n'a pas de valeur
        self.assertEqual(doubles.scores({"a": one, "b": two}, truth)["Temperature"], {"a": [1.0] * 3, "b": [2.0] * 3})


if __name__ == "__main__":
    unittest.main()
