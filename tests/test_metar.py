"""METAR. Lancer : python -m unittest tests.test_metar"""
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import metar  # noqa: E402

TIME = datetime(2026, 12, 29, 11, 30, tzinfo=timezone.utc)


def message(raw="METAR LFBO 291130Z AUTO 32006KT 290V350 9999 FEW018 SCT023 BKN030 12/07 Q1029", time=TIME, **other):
    """Message tel que l'API le renvoie."""
    return {"icaoId": "LFBO", "obsTime": int(time.timestamp()), "receiptTime": "2026-12-29T11:32:26.002Z", "temp": 12, "dewp": 7, "wdir": 320,
            "wspd": 6, "altim": 1029, "rawOb": raw, "lat": 43.621, "lon": 1.379, "elev": 150, "name": "Toulouse/Blagnac Arpt, OC, FR", **other}


class Metar(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        patch = mock.patch.object(metar, "OUT", Path(folder.name))
        patch.start()
        self.addCleanup(patch.stop)

    def test_parse(self):
        row = metar.parse(message())
        self.assertEqual(list(row), metar.COLUMNS)
        self.assertEqual(list(row.values())[:11], ["2026-12-29 11:30Z", "LFBO", "12", "7", "320", "11.1", "", "1029", 10000, "", "FEW018 SCT023 BKN030"])

    def test_parse_weather(self):
        raw = "METAR LFBO 291130Z 28024G35KT 1500 R14R/1000U +TSRA BKN018CB OVC030/// M02/M03 Q0998 TEMPO 0300 FG VV001"
        row = metar.parse(message(raw, temp=-2, wgst=35, wxString="+TSRA"))
        self.assertEqual((row["Temperature"], row["GustStrength"], row["Visibility"], row["Weather"]), ("-2", "64.8", 1500, "+TSRA"))
        self.assertEqual(row["Clouds"], "BKN018CB OVC030")  # sans la tendance

    def test_parse_missing(self):
        row = metar.parse(message("METAR LFBO 291130Z AUTO VRB02KT CAVOK ///// Q////", temp=None, dewp=None, altim=None, wdir="VRB"))
        self.assertEqual((row["Temperature"], row["Pressure"], row["WindAngle"], row["Visibility"], row["Clouds"]), ("", "", "VRB", 10000, "CAVOK"))
        self.assertEqual(metar.parse(message("METAR LFBO 291130Z AUTO 32006KT //// ////// 12/07 Q1029"))["Visibility"], "")

    def test_position(self):
        distance, direction = metar.position(43.621, 1.379)
        self.assertAlmostEqual(distance, 14.6, delta=0.5)
        self.assertAlmostEqual(direction, 22, delta=2)

    def test_save(self):
        far = message(icaoId="LFLL", lat=45.726, lon=5.081)
        midnight = message(time=TIME + timedelta(hours=12, minutes=30))
        self.assertEqual(metar.save([message(), far, midnight]), 2)
        self.assertEqual(metar.save([message(temp=13, receiptTime="2026-12-29T11:50:00.000Z"), message()]), 0)
        rows = metar.read(metar.OUT / "2026/12/2026-12-29.csv")
        self.assertEqual([(r["station"], r["Temperature"]) for r in rows], [("LFBO", "13")])  # la correction est gardée, même listée avant
        self.assertEqual(len(metar.read(metar.OUT / "2026/12/2026-12-30.csv")), 1)
        self.assertEqual([(s["station"], s["nom"]) for s in metar.read(metar.OUT / "stations.csv")], [("LFBO", "Toulouse/Blagnac Arpt")])

    def test_missing_hours(self):
        self.assertEqual(metar.missing_hours(TIME), 3)
        metar.save([message()])
        for late, hours in ((1, 3), (10, 11), (5000, 720)):
            self.assertEqual(metar.missing_hours(TIME + timedelta(hours=late)), hours)

    def test_main(self):
        with mock.patch.object(sys, "argv", ["metar.py", "--heures", "7"]), mock.patch.object(metar.time, "sleep"), \
                mock.patch.object(metar, "fetch", return_value=[message()]) as fetch:
            metar.main()
            ends = [call.args[0] for call in fetch.call_args_list]
            self.assertEqual([b - a for a, b in zip(ends, ends[1:])], [timedelta(hours=3)] * 2)
            fetch.return_value = []
            with self.assertRaises(SystemExit):
                metar.main()


if __name__ == "__main__":
    unittest.main()
