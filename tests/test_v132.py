"""V1.3.2 et sa PI. Lancer : python -m unittest tests.test_v132"""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import forecast as fc  # noqa: E402
import forecast_v121 as v121  # noqa: E402
import forecast_v131 as v131  # noqa: E402
import forecast_v132 as v132  # noqa: E402
import membres_v132  # noqa: E402
import pi_station as pi  # noqa: E402
import pi_v132  # noqa: E402

DOSES = {column: [0.5, 0.5, 1.0] for column in v132.CORRECTED}


def table(value, rows=25, **more):
    """Prévision inventée, avec la même valeur partout."""
    base = {"emission": "2027-01-02 06:00", "heure": "2027-01-02 06:00", "echeance": range(rows), **{column: float(value) for column in fc.SCORED}}
    return pd.DataFrame({**base, "RainChance": value, "CloudOctas": 5.0, "ConvectionChance": 3, "temps": "couvert", **more})


class V132(unittest.TestCase):
    def test_combine(self):
        out = v132.combine(table(10), table(20), table(12), DOSES, np.arange(25), v132.BANDS)
        self.assertEqual(out["Temperature"].tolist()[3], 21)  # 20 + 0,5 x (12 - 10)
        self.assertEqual(out["Temperature"].iloc[-1], 22)
        self.assertEqual((out["WindStrength"] == 20).all() and (out[fc.WIND_ANGLE] == 20).all(), True)
        self.assertEqual((out["Rain"] == 12).all() and (out["RainChance"] == 12).all() and (out["temps"] == "couvert").all(), True)

    def test_humidity_bounds(self):
        self.assertEqual(v132.combine(table(50), table(99), table(90), DOSES, np.arange(25), v132.BANDS)["Humidity"].max(), 100)

    def test_fit(self):
        change, leads = np.random.default_rng(0).normal(size=(40, 25)), np.tile(np.arange(25), (40, 1))
        gap = np.where(leads <= 6, 0.3, 0.8) * change
        gap[0] = np.nan
        self.assertEqual(v132.fit(gap.ravel(), change.ravel(), leads.ravel(), v132.BANDS), [0.3, 0.8, 0.8])

    def test_run_waits_for_all(self):
        with tempfile.TemporaryDirectory() as name:
            root, issue = Path(name), pd.Timestamp("2027-01-02 06:00")
            (root / "dosages.json").write_text(json.dumps({"jour": DOSES}))
            paths = {fc: "forecast_path", v121: "path_of", v131: "path_of"}
            patches = [mock.patch.object(module, function, side_effect=lambda issue, k=k: root / f"{k}-{issue:%d_%H}.csv") for k, (module, function) in enumerate(paths.items())]
            patches += [mock.patch.multiple(v132, DOSES=root / "dosages.json", LATEST=root / "derniere.json"), mock.patch.object(v132, "path_of", side_effect=lambda issue: root / f"new-{issue:%d_%H}.csv")]
            for patch in patches:
                patch.start()
                self.addCleanup(patch.stop)
            table(10).to_csv(root / "0-02_06.csv", index=False)
            table(20).to_csv(root / "1-02_06.csv", index=False)
            v132.run(issue + pd.Timedelta(minutes=10))
            self.assertFalse((root / "new-02_06.csv").exists())
            table(12).to_csv(root / "2-02_06.csv", index=False)
            v132.run(issue + pd.Timedelta(minutes=10))
            self.assertEqual(pd.read_csv(root / "new-02_06.csv")["Temperature"].iloc[3], 21)
            self.assertEqual(len(json.loads((root / "derniere.json").read_text())["lignes"]), 25)

    def test_stretch(self):
        draw = np.random.default_rng(0)
        before = {"Temperature": draw.normal(5, 2, (25, 25)), "WindStrength": draw.uniform(0, 3, (25, 25)), "GustStrength": draw.uniform(0, 4, (25, 25)), "Humidity": draw.uniform(50, 90, (25, 25))}
        after = membres_v132.stretch({name: values.copy() for name, values in before.items()})
        np.testing.assert_allclose(after["Temperature"].mean(axis=1), before["Temperature"].mean(axis=1))
        np.testing.assert_allclose((after["Temperature"].std(axis=1) / before["Temperature"].std(axis=1))[[0, 24]], [1.10, 1.15])
        np.testing.assert_array_equal(after["Humidity"], before["Humidity"])
        self.assertTrue((after["WindStrength"] >= 0).all() and (after["GustStrength"] >= after["WindStrength"]).all())
        self.assertEqual(membres_v132.stretch({}), {})

    def test_pi_keeps_observed_row(self):
        tables = [table(value).drop(columns="emission").assign(depart="2027-01-02 08Z") for value in (10, 20, 12)]
        out = pi_v132.combined(tables, DOSES)
        self.assertEqual((out["Temperature"].iloc[0], out["Temperature"].iloc[1]), (20, 21))
        self.assertEqual(len(out), pi.STEPS + 1)


if __name__ == "__main__":
    unittest.main()
