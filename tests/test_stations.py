"""Stations Météo-France à 6 minutes. Lancer : python -m unittest tests.test_stations"""
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import archive_stations  # noqa: E402
import stations  # noqa: E402

ITEM = {"geo_id_insee": "31069001", "validity_time": "2027-01-02T08:54:00Z", "t": "282.75", "td": "281.15", "u": "90.0", "dd": "300.0", "ff": "7.6",
        "raf10": "10.8", "ddraf10": "290.0", "rr_per": "0.2", "insolh": "", "ray_glo01": "11900.0", "pres": "98530.0", "pmer": "100320.0", "vv": "13390.0"}


class Stations(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        for module in (stations, archive_stations):
            patch = mock.patch.object(module, "OUT", self.folder / "stations")
            patch.start()
            self.addCleanup(patch.stop)

    def test_unites(self):
        row = stations.convert(ITEM)
        self.assertEqual([row[c] for c in ("time", "Temperature", "WindStrength", "GustStrength", "Pressure", "Radiation", "Rain", "Sunshine", "Soil10")],
                         ["2027-01-02 08:54Z", "9.6", "27.4", "38.9", "1003.2", "11.9", "0.2", "", ""])

    def test_rien_en_double_et_nebulosite_gardee(self):
        item = {**ITEM, "validity_time": "2027-01-02T08:00:00Z"}
        place = ("2027-01-02 08:00Z", "31069001")
        self.assertEqual(stations.save([stations.convert(item)], {place: "8"}), 1)
        self.assertEqual(stations.save([stations.convert(item), stations.convert(ITEM)]), 1)
        rows = stations.read(stations.OUT / "2027/01/2027-01-02.csv")
        self.assertEqual([(row["time"], row["Cloud"]) for row in rows], [("2027-01-02 08:00Z", "8"), ("2027-01-02 08:54Z", "")])

    def test_rayon(self):
        listing = [{"Id_station": str(k), "Nom_usuel": "X", "Latitude": lat, "Longitude": "1.31", "Altitude": "100"} for k, lat in enumerate(("44.5", "43.6", "43.51"))]
        self.assertEqual([station["station"] for station in stations.nearby(listing)], ["2", "1"])

    def test_archive_seulement_si_la_copie_est_bonne(self):
        for day in ("2027-01-31", "2027-02-01"):
            stations.save([stations.convert({**ITEM, "validity_time": f"{day}T08:00:00Z"})])
        now, old = datetime(2027, 3, 3, tzinfo=timezone.utc), self.folder / "stations/2027/01/2027-01-31.csv"
        ready, copy = self.folder / "prete", self.folder / "copie"
        archive_stations.main("preparer", ready, now=now)
        self.assertEqual([path.name for path in ready.iterdir()], ["stations-2027-01.csv.gz"])
        copy.mkdir()
        with self.assertRaises(SystemExit):
            archive_stations.main("retirer", ready, copy, now)
        self.assertTrue(old.exists())
        (copy / "stations-2027-01.csv.gz").write_bytes((ready / "stations-2027-01.csv.gz").read_bytes())
        archive_stations.main("retirer", ready, copy, now)
        self.assertFalse(old.exists())
        self.assertTrue((self.folder / "stations/2027/02/2027-02-01.csv").exists())


if __name__ == "__main__":
    unittest.main()
