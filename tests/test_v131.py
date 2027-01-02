"""V1.3.1. Lancer : python -m unittest tests.test_v131"""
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
import forecast_v131 as v131  # noqa: E402


def station(days=90):
    """Relevés inventés, heure par heure."""
    hours = pd.date_range("2026-10-01", periods=24 * days, freq="h")
    day, noise = 2 * np.pi * np.arange(len(hours)) / 24, np.random.default_rng(0).normal(size=(4, len(hours)))
    return pd.DataFrame({"T": 10 + 5 * np.sin(day) + noise[0], "H": 70 - 10 * np.sin(day) + noise[1], "P": 1015 + noise[2], "W": 6 + abs(noise[3]), "U": noise[0], "V": noise[1],
                         "G": 12 + abs(noise[3]), "R": (noise[0] > 1.5) * 0.4}, index=hours)


def reports(hourly, names=("LFBO", "LFBA")):
    """METAR inventés, toutes les 30 min, tels qu'ils sont dans les fichiers."""
    times = pd.date_range(hourly.index[0] - pd.Timedelta(days=2), hourly.index[-1] + pd.Timedelta(hours=3), freq="30min")
    draw = np.random.default_rng(1)
    return pd.concat([pd.DataFrame({
        "time": times.strftime("%Y-%m-%d %H:%MZ"), "station": name, "Temperature": draw.integers(0, 20, len(times)).astype(str), "DewPoint": "5", "WindAngle": "270", "WindStrength": "20.4",
        "GustStrength": np.nan, "Pressure": draw.integers(990, 1030, len(times)).astype(str), "Visibility": "10000", "Weather": draw.choice(["-RA", ""], len(times)),
        "Clouds": draw.choice(["CAVOK", "SCT030", "BKN030CB"], len(times))}) for name in names], ignore_index=True)


class V131(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.hourly = station()
        cls.files = reports(cls.hourly)
        cls.table = v131.messages([cls.files])
        cls.model = v131.learn(cls.hourly, cls.table)
        cls.issue = pd.Timestamp("2026-12-20 12:00")

    def test_cover(self):
        self.assertEqual([v131.cover(text) for text in ("CAVOK", "", "FEW010 BKN200", "SCT030CB", "VV///", "///CB")], [0, 0, 6.5, 4, 8, 0])
        self.assertEqual(v131.cover("FEW010 BKN200", low=True), 2)

    def test_messages(self):
        rows = pd.DataFrame({"time": ["2026-12-29 11:30Z"] * 3, "station": ["A", "B", "C"], "Temperature": ["1", None, "2"], "DewPoint": "0", "Pressure": "1000", "WindAngle": ["270", "VRB", "180"],
                             "WindStrength": ["10", "4", "10"], "GustStrength": [None, None, "50"], "Weather": ["+SHRA", "VCSH", "-DZ"], "Clouds": ["OVC010", None, "CAVOK"]})
        found = v131.messages([rows]).set_index("station")
        self.assertEqual(found["R"].tolist(), [3, 0, 1])
        self.assertAlmostEqual(found.loc["A", "U"], -10)
        self.assertEqual((found.loc["B", "U"], found.loc["C", "G"]), (0, 50))
        self.assertTrue(np.isnan(found.loc["B", "N"]))

    def test_moments(self):
        found = v131.moments(["2026-12-20 12:00", "2026-07-01 12:00"])
        self.assertEqual([f"{t:%H:%M}" for t in found], ["10:30", "09:30"])  # 30 min avant, en UTC

    def test_forecast(self):
        out = v131.forecast(self.model, self.hourly, self.table, self.issue)
        self.assertEqual((len(out), out["heure"].iloc[0], out["heure"].iloc[-1]), (25, "2026-12-20 12:00", "2026-12-21 12:00"))
        self.assertFalse(out.isna().any(axis=None))
        self.assertTrue(out["RainChance"].between(0, 100).all() and out["CloudOctas"].between(0, 8).all() and (out["GustStrength"] >= out["WindStrength"]).all())
        self.assertTrue(out["temps"].str.fullmatch("(degage|nuageux|couvert)(-pluie|-averses)?").all())

    def test_no_future(self):
        """Ni les relevés ni les METAR postérieurs ne changent une prévision."""
        wanted = v131.forecast(self.model, self.hourly, self.table, self.issue)
        hourly, table = self.hourly.copy(), self.table.copy()
        hourly.loc[hourly.index >= self.issue] = 99
        table.loc[table.index > "2026-12-20 10:30+00:00", v131.LEVELS] = 99
        pd.testing.assert_frame_equal(v131.forecast(self.model, hourly, table, self.issue), wanted)

    def test_same_inputs(self):
        """Les variables d'un départ sont les mêmes à l'apprentissage et en direct."""
        _, _, learned, _ = v131.prepare(self.hourly, self.table)
        row = self.hourly.index.get_loc(self.issue - pd.Timedelta(hours=1))
        recent = self.table[self.table.index > "2026-12-17"]
        np.testing.assert_array_equal(v131.airports(recent, v131.moments([self.issue]), self.model["stations"])[0], learned[row])

    def test_missing(self):
        self.assertIsNone(v131.forecast(self.model, self.hourly, self.table[self.table.index < "2026-12-10"], self.issue))
        self.assertIsNone(v131.forecast(self.model, self.hourly[self.hourly.index < self.issue - pd.Timedelta(hours=3)], self.table, self.issue))

    def test_weather(self):
        raw = np.zeros((4, len(v131.TARGETS)))
        raw[:, v131.TARGETS.index("cover")] = [1, 4, 7, 7]
        raw[:, v131.TARGETS.index("wet")] = [0, 0, 1, 1]
        raw[:, v131.TARGETS.index("storm")] = [1, 0, 0, 1]
        self.assertEqual(v131.weather(raw, np.array([3, 6, 0.5, 0.5])).tolist(), ["degage", "nuageux", "couvert-pluie", "couvert-averses"])

    def test_run(self):
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name)
            np.savez_compressed(folder / "modele.npz", **self.model)
            with mock.patch.multiple(v131, FOLDER=folder, MODEL=folder / "modele.npz", LATEST=folder / "derniere.json", read_files=lambda days: [self.files]), \
                    mock.patch.object(v131.metar, "fetch", side_effect=OSError("panne")), mock.patch.object(fc, "load_hourly", return_value=self.hourly):
                v131.run(pd.Timestamp("2026-12-20 12:07"))
                self.assertEqual(sorted(p.name for p in folder.glob("2026/12/*.csv")), ["2026-12-19_18.csv", "2026-12-20_00.csv", "2026-12-20_06.csv", "2026-12-20_12.csv"])
                content = json.loads((folder / "derniere.json").read_text())
                self.assertEqual((content["emission"], len(content["lignes"])), ("2026-12-20 12:00", 25))


if __name__ == "__main__":
    unittest.main()
