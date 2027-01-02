"""V1.3.3, ses scénarios et sa PI. Lancer : python -m unittest tests.test_v133"""
import json
import re
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import dispersion  # noqa: E402
import forecast as fc  # noqa: E402
import forecast_v133 as v133  # noqa: E402
import membres_v132 as m132  # noqa: E402
import membres_v133 as m133  # noqa: E402
import pi_station as pi  # noqa: E402
import pi_v133  # noqa: E402


def table(value, rows=25, **more):
    """Prévision inventée, avec la même valeur partout."""
    base = {"emission": "2027-01-02 06:00", "heure": "2027-01-02 06:00", "echeance": range(rows), **{column: float(value) for column in fc.SCORED}}
    return pd.DataFrame({**base, "RainChance": value, "CloudOctas": 5.0, "ConvectionChance": 3, "temps": "couvert", **more})


class V133(unittest.TestCase):
    def test_assemble(self):
        values = {"T": np.full(25, 8.04), "H": np.full(25, 103.0), "P": np.full(25, 1010.0), "G": np.full(25, 15.0)}
        out = v133.assemble(values, values, table(20), table(12))
        self.assertEqual((out["Temperature"][0], out["Humidity"][0], out["Pressure"][0]), (8, 100, 1010))
        self.assertTrue((out["WindStrength"] == 20).all() and (out["GustStrength"] == 20).all())  # une rafale n'est jamais sous le vent
        self.assertTrue((out["Rain"] == 12).all() and (out["temps"] == "couvert").all())
        self.assertEqual(out["HumidityBrut"][0], 103)

    def test_missing_neighbour_takes_usual_value(self):
        filled, _ = v133.ready(pd.DataFrame({"a": [np.nan, 2.0], "b": [1.0, np.nan]}), pd.Series({"a": 5.0, "b": 7.0}))
        self.assertEqual(filled.to_numpy().tolist(), [[5, 1], [2, 7]])

    def test_ridge_group(self):
        rng = np.random.default_rng(0)
        own, other = rng.normal(size=(4000, 3)), rng.normal(size=(4000, 2))
        y = np.column_stack([4 + own @ [1, 2, 0] + other @ [0.5, 0]])
        weights = v133.ridge_group(own, other, y)
        self.assertLess(np.abs(weights[:, 0] - [4, 1, 2, 0, 0.5, 0]).max(), 0.05)

    def test_recent_errors(self):
        issues = pd.date_range("2026-11-20", periods=120, freq="6h")
        past = pd.DataFrame({"emission": np.repeat(issues, 25), "echeance": np.tile(range(25), 120), "HumidityBrut": 70.0, "GustStrengthBrut": 10.0})
        hours = pd.date_range("2026-11-01", periods=24 * 70, freq="h")
        hourly, issue = pd.DataFrame({"H": 80.0, "G": 10.0}, index=hours), issues[-1] + pd.Timedelta(hours=6)
        out = v133.corrected({"T": np.zeros(25), "H": np.full(25, 70.0), "G": np.full(25, 10.0)}, past, hourly[hourly.index < issue], issue)
        self.assertTrue((out["H"] > 72).all() and (out["H"] <= 80).all())
        self.assertTrue(np.allclose(out["G"], 10))

    def test_models_are_complete(self):
        for folder in (v133.MODELS, pi_v133.MODELS):
            models = v133.load(folder)
            self.assertEqual((len(models["reseaux"]), sorted(models["arbres"])), (8, ["G", "H", "P", "T"]))
            self.assertEqual(len(models["infos"]["habituel"]), len(models["ridge"]["other_center"]))
            self.assertTrue(all(np.isfinite(value).all() for value in models["ridge"].values()))

    def test_members_keep_mean(self):
        values = np.random.default_rng(1).normal(10, 1, size=(25, 25))
        out = m132.stretch({"Temperature": values.copy()}, m133.STRETCH)["Temperature"]
        self.assertTrue(np.allclose(out.mean(axis=1), values.mean(axis=1)))
        self.assertTrue((out.std(axis=1) > 1.09 * values.std(axis=1)).all())

    def test_width_follows_the_situation(self):
        issues = pd.date_range("2026-11-01", periods=40, freq="6h")
        frame = pd.concat([table(10, emission=str(issue)) for issue in issues]).assign(emission=np.repeat(issues, 25))
        hourly = pd.DataFrame(1.0, index=pd.date_range("2026-10-01", "2026-11-12", freq="h"), columns=list("THPWUVGR"))
        errors = {column: np.ones((30, 25)) for column in ("Temperature", *dispersion.COLUMNS)}
        sizes = dispersion.Sizes(frame, hourly, (issues[:30], errors, None))
        self.assertIsNone(sizes.sizes("Pressure", pd.Timestamp("2026-11-01")))  # trop peu de passé : rien ne change
        self.assertTrue((sizes.scaled(issues[-1])[1]["Pressure"] == 1).all())
        today = np.ones((40, 25))
        today[-1] = 2
        sizes.models["Pressure", pd.Timestamp("2026-11-01")] = today
        found = sizes.scaled(issues[-1])[1]
        self.assertTrue((found["Pressure"] == 2).all() and (found["Temperature"] == 1).all())
        self.assertEqual(sizes.width(issues[-1]), {"Pressure": 2.0})

    def test_pi_keeps_observed_row(self):
        found = {key: np.full((1, pi.STEPS), value) for key, value in {"T": 7.0, "H": 90.4, "P": 1000.0, "G": 30.0}.items()}
        out = pi_v133.combined(found, table(20), table(12))
        self.assertEqual((out["Temperature"][0], out["Temperature"][1], out["Humidity"][1], out["GustStrength"][1]), (12, 7, 90, 30))
        self.assertEqual((out["WindStrength"][1], out["Rain"][1]), (20, 12))

    def test_every_double_has_its_tab(self):
        pages = Path(__file__).resolve().parents[1] / "pages"
        doubles = json.loads((v133.fc.ROOT / "data" / "oper.json").read_text())["double"]
        for name in ("onglets.js", "version.js", "comparaison.js", "jours.js"):
            self.assertTrue(all(f'"{version}"' in (pages / name).read_text() for version in doubles), name)

    def test_learning_page_links(self):
        root = Path(__file__).resolve().parents[1]
        text = (root / "pages" / "methode.html").read_text()
        part = text[text.index('id="apprentissage"'):text.index('id="resume"')]
        for name in re.findall(r"blob/main/scripts/([\w.]+)", part):
            self.assertTrue((root / "scripts" / name).exists(), name)
        for page, anchor in re.findall(r'href="\./(reglages|cours)\.html#([\w-]+)"', part):
            self.assertIn(f'id="{anchor}"', (root / "pages" / f"{page}.html").read_text())

    def test_models_learned_before_the_january_test(self):
        made = json.loads((v133.MODELS / "infos.json").read_text())["jusqu_a"]
        self.assertTrue(made < "2027-01-01" or made > "2027-01-31")

    def test_scores_have_every_version(self):
        scores = json.loads(v133.RESULT.read_text())["variables"]["Temperature"]["0-24"]
        self.assertEqual(sorted(scores), ["v111", "v116", "v122", "v131", "v132", "v133"])


if __name__ == "__main__":
    unittest.main()
