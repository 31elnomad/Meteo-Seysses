"""V1.2.2 : moyenne de trois méthodes. Lancer : python -m unittest tests.test_v121 (sans lightgbm ni torch)"""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import essai_v121 as v121  # noqa: E402
import forecast as fc  # noqa: E402
import forecast_v121 as live  # noqa: E402
import membres_v121 as membres  # noqa: E402


class OtherMethod(unittest.TestCase):
    def setUp(self):
        index = pd.date_range("2026-01-01", periods=700, freq="h")
        noise = np.random.default_rng(3)
        self.hourly = pd.DataFrame({key: 10 + np.cumsum(noise.normal(0, 0.3, len(index))) for key in "TPWGUV"}, index=index)
        self.hourly["H"], self.hourly["R"] = 60 + noise.normal(0, 5, len(index)), np.where(noise.random(len(index)) < 0.1, 1.0, 0)

    def test_scenarios_de_pluie_de_la_v116(self):
        rain = np.random.default_rng(4).random((25, 25))
        ordered = membres.sorted_rain(rain.tolist())
        totals = ordered[:fc.HORIZON].sum(axis=0)
        self.assertTrue((np.diff(totals) >= 0).all())  # du plus sec au plus arrosé
        self.assertEqual(sorted(map(tuple, ordered.T)), sorted(map(tuple, rain.T)))  # les 25 mêmes pluies, entières

    def test_duels(self):
        names = {"v11": 3.0, "v116": 2.0, "v121": 1.0}
        table = pd.DataFrame([{"emission": f"2026-01-{day:02d} 00:00", **{f"{key}_{name}": value for name, value in names.items() for key in [f"crps_{column}" for column in membres.base.SCORES] + [f"dans_{column}" for column in membres.base.SCORES[:-1]]},
                               **{f"risque_{event}_{name}": 0.5 for event in membres.base.EVENTS for name in names}, **{f"vu_{event}": 0.0 for event in membres.base.EVENTS}} for day in range(1, 29)])
        found = membres.duels(table, 7)
        self.assertEqual([found[duel]["erreur"]["Temperature"][place] for duel in ("v121_v11", "v121_v116") for place in ("v11", "v117")], [3.0, 1.0, 2.0, 1.0])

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

    def test_correction_compte_en_jours(self):
        issues = pd.DatetimeIndex([*pd.date_range("2026-03-01", periods=80, freq="3h"), *pd.date_range("2026-03-11", periods=80, freq="6h")])
        predicted, observed = np.zeros((160, 25)), np.full((160, 25), 2.0)
        observed[:80] = 50  # plus de 10 jours avant le dernier départ : ne compte plus, même avec des départs moins nombreux
        self.assertLess(v121.corrected(predicted, observed, issues, 10, 5, 12)[-1].max(), 2)

    def test_departs_prevus(self):
        found = fc.departures("2027-01-02 03:00", "2027-01-02 23:00")
        self.assertEqual([t.hour for t in found], [6, 12, 18])

    def test_matrices_d_une_chaine(self):
        rows = pd.DataFrame({"emission": np.repeat(["2026-12-31 18:00", "2027-01-01 00:00", "2027-01-01 03:00"], 25), "echeance": np.tile(np.arange(25), 3), **{column: 1.0 for column in fc.SCORED}})
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(fc, "OUT", Path(folder)):
            chain = Path(folder) / "chaine"
            (chain / "2027" / "01").mkdir(parents=True)
            rows.to_csv(chain / "2027" / "01" / "tout.csv", index=False)
            fc.write_chain_matrices("v0", chain)
            self.assertEqual(json.loads((Path(folder) / "matrices" / "v0" / "index.json").read_text()), ["2026-12", "2027-01"])
            found = json.loads((Path(folder) / "matrices" / "v0" / "2027-01.json").read_text())
            self.assertEqual(found["emissions"], ["2027-01-01 00"])  # seulement 0, 6, 12 et 18 h
            self.assertEqual(len(found["prevu"]["Rain"][0]), 25)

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

    def test_reseau_applique_sans_torch(self):
        weights = {"center": np.array([1.0, 2]), "width": np.array([2.0, 1]), "shift": np.zeros((1, 2)), "scale": np.ones((1, 2)), "direct_weight": np.eye(2), "direct_bias": np.zeros(2)}
        for layer in (0, 3, 6):
            weights |= {f"deep_{layer}_weight": np.zeros((2, 2)), f"deep_{layer}_bias": np.zeros(2)}
        np.testing.assert_allclose(v121.apply_network(weights, np.array([[3.0, np.nan], [1, 50]])), [[[1, 0]], [[0, 5]]])  # manquant : moyenne ; extrême : limité à 5

    def test_prevision_en_direct(self):
        issue = pd.Timestamp("2026-01-29 06:00")
        hours = [issue + lead * v121.HOUR for lead in range(25)]
        ridge = pd.DataFrame({"emission": issue.strftime("%Y-%m-%d %H:%M"), "heure": [hour.strftime("%Y-%m-%d %H:%M") for hour in hours], "echeance": range(25), **{column: 10.0 for column in fc.SCORED}, "RainChance": 40})
        emissions = pd.date_range("2026-01-10", issue - v121.HOUR, freq="3h")
        past = pd.DataFrame({"emission": np.repeat(emissions, 25), "echeance": np.tile(range(25), len(emissions)), **{column: 50.0 for column in live.RAW.values()}})
        means, chance, rain = live.means, live.near_chance, live.v122.live
        live.means = lambda models, hourly, issues, own: ({key: np.full((1, 25), 50.0) for key in v121.COLUMNS}, np.full((1, 25), 359.8))
        live.near_chance = lambda models, hourly: [0.8, 0.6]
        live.v122.live = lambda hourly, issue, chance: live.v122.spread(2.4, chance)
        try:
            self.hourly["H"] = 60.0
            changed = self.hourly.copy()
            changed.loc[changed.index >= issue] = 99.0
            first, second = (live.forecast({}, hourly, issue, ridge, past) for hourly in (self.hourly, changed))
            self.hourly.loc[issue - v121.HOUR] = np.nan
            self.assertIsNone(live.forecast({}, self.hourly, issue, ridge, past))  # pas de relevé juste avant
        finally:
            live.means, live.near_chance, live.v122.live = means, chance, rain
        pd.testing.assert_frame_equal(first, second)
        self.assertTrue((first["HumidityBrut"] == 50).all() and first["Humidity"].between(52, 60).all())  # corrigée vers les 60 % observés
        self.assertEqual(list(first["RainChance"][:3]), [80, 60, 40])
        self.assertEqual(set(first[fc.WIND_ANGLE]), {0})
        self.assertAlmostEqual(first["Rain"][:24].sum(), 2.4)
        self.assertGreater(first["Rain"][0], first["Rain"][5])  # plus de pluie quand le risque est plus fort


if __name__ == "__main__":
    unittest.main()
