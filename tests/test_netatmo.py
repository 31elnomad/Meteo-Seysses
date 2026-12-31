"""Nouvelles tentatives de scripts/getdata_2.py. Lancer : python -m unittest tests.test_netatmo"""
import unittest
from unittest.mock import patch

import requests

from scripts import getdata_2 as gd


def answer(status, content=b"{}"):
    r = requests.Response()
    r.status_code, r._content, r.url = status, content, "https://api.netatmo.com/api/getmeasure"
    return r


@patch("scripts.getdata_2.time.sleep")
@patch("scripts.getdata_2.requests.get")
class Retries(unittest.TestCase):
    def setUp(self):
        gd._waited, gd._stations = 0, None

    def test_recovers(self, get, sleep):
        get.side_effect = [answer(503), requests.ConnectionError(), requests.Timeout(), answer(200)]
        self.assertEqual(gd.netatmo_get("u", {}).status_code, 200)
        self.assertEqual([c.args[0] for c in sleep.call_args_list], [3, 8, 20])

    def test_gives_up(self, get, sleep):
        get.return_value = answer(503)
        with self.assertRaises(requests.HTTPError):
            gd.netatmo_get("u", {})
        self.assertEqual(get.call_count, 5)

    def test_real_error_is_not_retried(self, get, sleep):
        get.return_value = answer(403)
        with self.assertRaises(requests.HTTPError):
            gd.netatmo_get("u", {})
        get.assert_called_once()

    def test_total_wait_is_limited(self, get, sleep):
        get.return_value = answer(503)
        for _ in range(6):
            with self.assertRaises(requests.HTTPError):
                gd.netatmo_get("u", {})
        self.assertLessEqual(sum(c.args[0] for c in sleep.call_args_list), gd.MAX_WAIT)

    def test_module_states(self, get, sleep):
        modules = [{"type": "NAModule2", "battery_percent": 64, "rf_status": 71}, {"type": "NAModule3"}, {"type": "autre", "battery_percent": 5}]
        self.assertEqual(gd.module_states({"body": {"devices": [{"type": "NAMain", "wifi_status": 50, "modules": modules}]}}),
                         [("Base", "", 50), ("Anémomètre", 64, 71), ("Pluviomètre", "", "")])

    @patch("scripts.getdata_2.get_access_token", return_value="jeton")
    def test_measures(self, token, get, sleep):
        stations = b'{"body": {"devices": [{"_id": "a", "type": "x", "modules": [{"_id": "v", "type": "NAModule2"}]}]}}'
        get.side_effect = [answer(200, stations), answer(503), answer(200, b'{"body": {"1794610950": [10, 90, 15, 180]}}')]
        table = gd.get_measures_between("2026-11-14", "2026-11-15")["NAModule2"]
        self.assertEqual(table["WindStrength"].tolist(), [10])
        get.side_effect = [answer(200, b'{"body": {"1794610950": [10, 90, 15, 180]}}')]
        gd.get_measures_between("2026-11-14", "2026-11-15")  # les modules ne sont pas redemandés
        self.assertEqual(get.call_count, 4)


if __name__ == "__main__":
    unittest.main()
