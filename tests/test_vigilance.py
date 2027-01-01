"""Vigilance : cartes inventées. Lancer : python -m unittest tests.test_vigilance"""
import json
import unittest

from scripts import vigilance


def card(begin, slices, end="2027-01-02T23:00:00Z"):
    """Carte officielle réduite : slices = [(phénomène, début, fin, couleur)]."""
    items = [{"phenomenon_id": p, "timelaps_items": [{"begin_time": a, "end_time": b, "color_id": c}]} for p, a, b, c in slices]
    return vigilance.read_map(json.dumps({"product": {"update_time": begin, "periods": [
        {"begin_validity_time": begin, "end_validity_time": end, "timelaps": {"domain_ids": [
            {"domain_id": "81", "phenomenon_items": []}, {"domain_id": "31", "phenomenon_items": items}]}}]}}), begin)


class Vigilance(unittest.TestCase):
    def test_la_carte_suivante_remplace_la_precedente(self):
        first = card("2027-01-01T05:00:00Z", [("1", "2027-01-01T14:00:00Z", "2027-01-02T05:00:00Z", 2)])
        second = card("2027-01-01T15:00:00Z", [("1", "2027-01-01T15:00:00Z", "2027-01-01T20:00:00Z", 3)])
        current, history = vigilance.advance(None, [], [first, second])
        self.assertEqual(history, [{"debut": "2027-01-01T14:00:00Z", "fin": "2027-01-01T15:00:00Z", "phenomene": "vent", "couleur": 2}])
        self.assertEqual(current["tranches"][0]["couleur"], 3)

    def test_sans_carte_c_est_inconnu_et_pas_vert(self):
        first = card("2027-01-01T05:00:00Z", [("1", "2027-01-01T05:00:00Z", "2027-01-02T23:00:00Z", 1)])
        later = card("2027-01-04T05:00:00Z", [("1", "2027-01-04T05:00:00Z", "2027-01-05T23:00:00Z", 1)], "2027-01-05T23:00:00Z")
        self.assertEqual(vigilance.advance(None, [], [first, later])[1],
                         [{"debut": "2027-01-02T23:00:00Z", "fin": "2027-01-04T05:00:00Z", "phenomene": "inconnu", "couleur": 0}])

    def test_tranches_qui_se_suivent(self):
        parts = [{"debut": a, "fin": b, "phenomene": "vent", "couleur": 2} for a, b in (("1", "2"), ("2", "3"), ("4", "5"))]
        self.assertEqual([(p["debut"], p["fin"]) for p in vigilance.merge(parts)], [("1", "3"), ("4", "5")])

    def test_couleur_sans_heures(self):
        text = json.dumps({"product": {"update_time": "2027-01-01T05:01:00Z", "periods": [
            {"begin_validity_time": "2027-01-01T05:00:00Z", "end_validity_time": "2027-01-01T23:00:00Z", "timelaps": {"domain_ids": [
                {"domain_id": "31", "phenomenon_items": [{"phenomenon_id": "4", "phenomenon_max_color_id": 2, "timelaps_items": []}]}]}}]}})
        self.assertEqual(vigilance.read_map(text, "x")["tranches"],
                         [{"debut": "2027-01-01T05:00:00Z", "fin": "2027-01-01T23:00:00Z", "phenomene": "crues", "couleur": 2}])

    def test_departement_absent(self):
        with self.assertRaises(ValueError):
            card("2027-01-01T05:00:00Z", [])


if __name__ == "__main__":
    unittest.main()
