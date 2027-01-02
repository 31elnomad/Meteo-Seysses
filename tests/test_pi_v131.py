"""PI V1.3.1. Lancer : python -m unittest tests.test_pi_v131"""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import forecast_v131 as v131  # noqa: E402
import pi_station as pi  # noqa: E402
import pi_v131 as piv  # noqa: E402
from tests.test_pi import station  # noqa: E402
from tests.test_v131 import reports  # noqa: E402


class PiV131(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.table = pi.quarters(station())
        cls.features = pi.inputs(cls.table)
        hours = pd.DataFrame(index=pd.date_range("2026-01-01", "2026-02-10", freq="h"))
        cls.files = reports(hours)
        cls.messages = v131.messages([cls.files])
        cls.model = piv.learn(cls.table[cls.table.index <= "2026-02-08 00:00+00:00"], cls.messages)
        cls.issue = pd.Timestamp("2026-02-09 12:00", tz="UTC")
        cls.now = cls.issue + pd.Timedelta(minutes=10)

    def run_one(self, table=None, messages=None, now=None):
        table = self.table if table is None else table
        return piv.forecast(self.model, table, pi.inputs(table), self.messages if messages is None else messages, self.issue, now or self.now)

    def test_format(self):
        out = self.run_one()
        self.assertEqual((len(out), out["depart"].iloc[0], out["heure"].iloc[0], out["heure"].iloc[-1]), (25, "2026-02-09 12Z", "2026-02-09 13:00", "2026-02-09 19:00"))
        self.assertEqual(out.columns.tolist()[-5:], ["RainChance", "CloudOctas", "ConvectionChance", "temps", "calcul"])
        self.assertFalse(out.isna().any(axis=None))
        self.assertTrue(out["temps"].str.fullmatch("(degage|nuageux|couvert)(-pluie|-averses)?").all())
        self.assertAlmostEqual(out["Temperature"].iloc[0], self.table.loc[self.issue, "T"], delta=0.06)

    def test_no_future(self):
        table, messages = self.table.copy(), self.messages.copy()
        table.loc[table.index > self.issue] = 99
        messages.loc[messages.index > self.issue, v131.LEVELS] = 99
        pd.testing.assert_frame_equal(self.run_one(table, messages), self.run_one())

    def test_waits_for_reports(self):
        """Sans les METAR de l'heure, on attend ; après H+50, on part avec les précédents."""
        old = self.messages[self.messages.index != self.issue]
        self.assertIsNone(self.run_one(messages=old))
        self.assertIsNotNone(self.run_one(messages=old, now=self.issue + pd.Timedelta(minutes=55)))

    def test_run(self):
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name) / piv.NAME
            folder.mkdir()
            np.savez_compressed(folder / "modele.npz", **self.model)
            with mock.patch.multiple(piv, MODEL=folder / "modele.npz", LATEST=folder / "derniere.json", RESULT=folder / "comparaison.json"), mock.patch.object(pi, "OUT", Path(name)), \
                    mock.patch.object(pi, "load", return_value=self.table), mock.patch.object(v131, "read_files", return_value=[self.files]):
                piv.run(self.now)
                self.assertEqual(pi.missing(self.now, folder=piv.NAME), [])
                content = json.loads((folder / "derniere.json").read_text())
                self.assertEqual((content["depart"], len(content["lignes"])), ("2026-02-09 12Z", 25))
                self.assertIsNone(json.loads((folder / "comparaison.json").read_text())["direct"])  # les autres PI n'ont aucun départ ici


if __name__ == "__main__":
    unittest.main()
