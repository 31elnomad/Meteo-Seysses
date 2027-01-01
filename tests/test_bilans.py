"""Records battus : bilans inventés. Lancer : python -m unittest tests.test_bilans"""
import csv
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

from scripts import bilans


def days(first, last, **changes):
    """Bilans tous identiques entre deux dates ; `changes` : {"d2026_01_10": {"tmax": 30}} modifie un jour."""
    rows, day = [], first
    while day <= last:
        row = {name: 10.0 for name in bilans.FIELDS}
        row.update({"date": day.isoformat(), "releves": 288, "rafale_dir": "N", "pluie": 1.0}, **changes.get(f"d{day:%Y_%m_%d}", {}))
        rows.append(row)
        day += timedelta(days=1)
    return rows


class Records(unittest.TestCase):
    first = date(2024, 1, 1)

    def found(self, last, today, **changes):
        return bilans.beaten(days(self.first, last, **changes), today)

    def test_rien_sans_changement(self):
        self.assertEqual(self.found(date(2026, 1, 20), "2026-01-21"), [])  # une égalité ne compte pas

    def test_record_de_la_station_en_cours_de_journee(self):
        found = self.found(date(2026, 1, 20), "2026-01-20", d2026_01_20={"rafale": 80.0, "releves": 50})
        self.assertEqual([(r["nom"], r["valeur"], r["ancien"], r["portee"]) for r in found], [("Rafale", 80.0, 10.0, "absolu")])

    def test_journee_incomplete_pas_jugee(self):
        self.assertEqual(self.found(date(2026, 1, 20), "2026-01-20", d2026_01_20={"tmoy": 25.0, "releves": 50}), [])
        self.assertEqual([r["nom"] for r in self.found(date(2026, 1, 20), "2026-01-21", d2026_01_20={"tmoy": 25.0})], ["Journée la plus chaude"])

    def test_record_du_mois(self):
        found = self.found(date(2026, 1, 20), "2026-01-21", d2024_07_01={"rafale": 90.0}, d2026_01_20={"rafale": 50.0})
        self.assertEqual([(r["valeur"], r["portee"]) for r in found if r["date"] == "2026-01-20"], [(50.0, "mois")])

    def test_pluie_du_mois(self):
        wet = self.found(date(2026, 1, 20), "2026-01-21", d2026_01_19={"pluie": 1.0}, d2026_01_10={"pluie": 40.0})
        self.assertEqual([(r["date"], r["valeur"]) for r in wet if r["nom"] == "Cumul de pluie du mois"], [("2026-01-10", 49.0)])
        dry = {f"d2026_01_{day:02d}": {"pluie": 0.0} for day in range(1, 32)}
        self.assertEqual([r["date"] for r in self.found(date(2026, 1, 30), "2026-01-31", **dry)], [])  # mois pas fini
        self.assertEqual([(r["nom"], r["date"]) for r in self.found(date(2026, 1, 31), "2026-02-01", **dry)], [("Mois le plus sec", "2026-01-31")])


class Journee(unittest.TestCase):
    def test_ecriture_relue_avec_les_memes_colonnes(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "jour.csv"
            bilans.write(path, days(date(2027, 1, 1), date(2027, 1, 1)))
            with path.open(newline="") as file:
                reader = csv.DictReader(file)
                rows = list(reader)
        self.assertEqual(reader.fieldnames, bilans.FIELDS)
        self.assertEqual([(row["date"], row["pluie"]) for row in rows], [("2027-01-01", "1.0")])

    def test_moyennes_d_une_journee(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "2027-01-01.csv"
            line = "2027-01-01 {:02d}:{:02d}:00+01:00,{},1010.0,80,E,10,20,0.1\n"
            head = "heure,Temperature,Pressure,Humidity,WindAngle,WindStrength,GustStrength,Rain\n"
            path.write_text(head + "".join(line.format(i // 5, i % 5 * 12, 5 if i < 60 else 15) for i in range(120)), encoding="utf-8")
            day = bilans.daily(path)
            path.write_text(head + line.format(0, 0, 5), encoding="utf-8")
            self.assertIsNone(bilans.daily(path))  # trop peu de relevés
        self.assertEqual([day[key] for key in ("date", "n", "lastHour", "tmin", "tmax", "tmean", "windE", "windN", "gust", "rain")],
                         ["2027-01-01", 120, 23, 5, 15, 10, 10, 0, 20, 12])


if __name__ == "__main__":
    unittest.main()
