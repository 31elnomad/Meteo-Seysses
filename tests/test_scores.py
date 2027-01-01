"""Prévisions en cours dans les scores : données inventées. Lancer : python -m unittest tests.test_scores"""
import sys
import unittest
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import forecast  # noqa: E402


class Running(unittest.TestCase):
    def setUp(self):
        self.now = pd.Timestamp("2027-01-02 09:00")
        hours = pd.date_range("2026-12-30", "2027-01-02 08:00", freq="h")
        self.hourly = pd.DataFrame({key: 1.0 for key in forecast.CORE_KEYS}, index=hours)
        self.allf = pd.concat([pd.DataFrame({"emission": e, "heure": pd.date_range(e, periods=forecast.POINTS, freq="h")})
                               for e in pd.date_range("2027-01-01 00:00", "2027-01-02 09:00", freq="3h")], ignore_index=True)

    def test_terminees_et_en_cours_sans_doublon(self):
        finished = set(forecast.complete_forecasts(self.allf, self.hourly)["emission"])
        running = forecast.running_forecasts(self.allf, self.hourly, self.now)
        self.assertEqual(max(finished), pd.Timestamp("2027-01-01 06:00"))
        self.assertFalse(finished & set(running))
        self.assertEqual(running[pd.Timestamp("2027-01-01 09:00")], 24)  # H+24 pas encore observée
        self.assertEqual(running[pd.Timestamp("2027-01-02 06:00")], 3)
        self.assertNotIn(self.now, running)  # aucune heure observée

    def test_ancienne_prevision_avec_un_trou(self):
        self.hourly.loc["2027-01-01 05:00"] = float("nan")  # jamais terminée, mais plus en cours non plus
        emission = pd.Timestamp("2027-01-01 03:00")
        self.assertNotIn(emission, set(forecast.complete_forecasts(self.allf, self.hourly)["emission"]))
        self.assertNotIn(emission, forecast.running_forecasts(self.allf, self.hourly, self.now))


if __name__ == "__main__":
    unittest.main()
