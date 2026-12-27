import unittest
from unittest.mock import call, patch

import requests

from scripts import getdata_2


def response(status, content=b"{}"):
    result = requests.Response()
    result.status_code = status
    result._content = content
    result.url = "https://api.netatmo.com/api/getmeasure"
    return result


class MeasurementRetryTests(unittest.TestCase):
    @patch("scripts.getdata_2.time.sleep")
    @patch("scripts.getdata_2.requests.get")
    @patch("scripts.getdata_2.get_station_data")
    @patch("scripts.getdata_2.get_access_token", return_value="token")
    def test_measurement_retries_transient_error(self, token, station, get, sleep):
        station.return_value = {"body": {"devices": [{
            "_id": "device", "type": "unknown", "modules": [
                {"_id": "wind", "type": "NAModule2"}
            ],
        }]}}
        get.side_effect = [
            response(503),
            response(200, b'{"body": {"1794610950": [10, 90, 15, 180]}}'),
        ]

        tables = getdata_2.get_measures_between("2026-11-14", "2026-11-15")

        self.assertEqual(tables["NAModule2"].iloc[0].tolist(), [10, "E", 15, "S"])
        self.assertEqual(get.call_count, 2)
        self.assertEqual(get.call_args_list[0], get.call_args_list[1])
        self.assertEqual(get.call_args.kwargs["params"]["module_id"], "wind")
        self.assertEqual(get.call_args.kwargs["timeout"], 60)
        sleep.assert_called_once_with(30)

    @patch("scripts.getdata_2.time.sleep")
    @patch("scripts.getdata_2.requests.get")
    def test_exhausted_retries_raise_without_final_sleep(self, get, sleep):
        get.return_value = response(503)
        with self.assertRaises(requests.HTTPError):
            getdata_2.netatmo_get("https://api.netatmo.com/api/getmeasure", {})
        self.assertEqual(get.call_count, 4)
        self.assertEqual(sleep.call_args_list, [call(30), call(60), call(90)])

    @patch("scripts.getdata_2.time.sleep")
    @patch("scripts.getdata_2.requests.get")
    def test_client_error_is_not_retried(self, get, sleep):
        get.return_value = response(400)
        with self.assertRaises(requests.HTTPError):
            getdata_2.netatmo_get("https://api.netatmo.com/api/getmeasure", {})
        get.assert_called_once()
        sleep.assert_not_called()


if __name__ == "__main__":
    unittest.main()
