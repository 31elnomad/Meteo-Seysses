"""La page Réglages dit la même chose que le code et les modèles enregistrés."""
import gzip
import html
import inspect
import json
import re
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import dispersion  # noqa: E402
import essai_v12 as essai  # noqa: E402
import essai_v121 as v121  # noqa: E402
import forecast as fc  # noqa: E402
import forecast_v16 as risk  # noqa: E402
import forecast_v131 as v131  # noqa: E402
import forecast_v132 as v132  # noqa: E402
import forecast_v133 as v133  # noqa: E402
import membres_v132  # noqa: E402
import membres_v133  # noqa: E402
import pi_doubles  # noqa: E402
import pi_v131  # noqa: E402

PI = fc.OUT / "pi"
NETWORKS = {"v122": fc.OUT / "v1-2-1", "v133": v133.FOLDER, "pi122": PI / "v1-2-2", "pi133": PI / "v1-3-3"}


def trees(path):
    """(nombre de variables, nombre d'arbres) d'un arbre enregistré."""
    text = gzip.decompress(path.read_bytes()).decode()
    return int(re.search(r"max_feature_idx=(\d+)", text)[1]) + 1, len(re.findall(r"^Tree=", text, re.M))


def wanted():
    """Valeurs attendues, lues dans le code et les modèles."""
    out = {"ridge.station": fc.RIDGE, "ridge.metar": v131.PENALTY, "ridge.voisins": fc.RIDGE / v133.WEIGHT ** 2, "v133.poids": v133.WEIGHT, "pluie.lambda": essai.RAIN_RIDGE, "risque.lambda": risk.PENALTY, "pi131.lambda": pi_v131.PENALTY,
           "pi122.pluie": pi_doubles.NEAR, "sc.nombre": fc.SCENARIOS, "sc.jours": fc.MARGIN_DAYS, "sc.heures": fc.NEAR_HOURS, "sc.min": fc.MARGIN_MIN, "chaud": v121.HOT}
    for name, settings in (("arbre", v121.TREES), ("pluiearbre", v121.RAIN_TREES)):
        for key in ("num_leaves", "learning_rate", "min_data_in_leaf", "lambda_l2"):
            out[f"{name}.{key}"] = settings[key]
        for key in ("feature_fraction", "bagging_fraction"):
            out[f"{name}.{key}"] = 100 * settings[key]
    out.update({f"corr.{key}": value[:2] for key, value in v121.CORRECTIONS.items()} | {f"corr133.{key}": value[:2] for key, value in v133.CORRECTIONS.items()})
    first, two = v121.NETS
    out["reseau.oubli"], out["reseau.penalite"] = (100 * first[0], 100 * two[0]), (first[1], two[1])
    source = inspect.getsource(v121.train_network)
    out["reseau.paquet"], out["reseau.epoques"] = map(int, re.search(r"batch, rounds = .*?, (\d+), (\d+)\n", source).groups())
    out["reseau.pas"] = float(re.search(r"OneCycleLR\(optimizer, ([\de.-]+)", source)[1])
    for name, folder in NETWORKS.items():
        with np.load(folder / "modeles" / "reseaux.npz") as file:
            one = {key[2:]: file[key].shape for key in file.files if key.startswith("0/")}
            out[f"reseau.{name}.nombre"] = len({key.split("/")[0] for key in file.files})
        out[f"reseau.{name}.neurones"], out[f"reseau.{name}.entrees"] = one["deep_0_weight"]
        out[f"reseau.{name}.sorties"] = one["deep_6_weight"][0]
        out[f"reseau.{name}.poids"] = sum(int(np.prod(shape)) for key, shape in one.items() if key.endswith(("weight", "bias")))
    day = NETWORKS["v122"] / "modeles"
    (out["arbre.vars"], out["arbre.nombre"]), (_, out["arbre.nombre_dir"]) = trees(day / "arbre-T.txt.gz"), trees(day / "arbre-U.txt.gz")
    out["pluiearbre.vars"], out["pluiearbre.nombre"] = trees(day / "pluie-0-0.txt.gz")
    out["arbre133.vars"], out["pi122.arbre"], out["pi133.arbre"] = (trees(NETWORKS[name] / "modeles" / "arbre-T.txt.gz")[0] for name in ("v133", "pi122", "pi133"))
    for name, path in (("v131", v131.MODEL), ("pi131", pi_v131.MODEL)):
        model = v131.load(path)
        out[f"{name}.vars"] = model["weights"].shape[1] - 1  # sans la constante
        out[f"{name}.aerodromes"], out[f"{name}.metar"] = len(model["stations"]), len(model["stations"]) * (len(v131.LEVELS) + len(v131.CHANGES))
    with np.load(v133.MODELS / "ridge.npz") as day, np.load(NETWORKS["pi133"] / "modeles" / "ridge.npz") as now:
        out["v133.vars"], out["v133.voisins"], out["pi133.vars"] = day["weights"].shape[2] - 1, day["other_center"].size, now["weights"].shape[2] - 1
        out["risque.vars"], out["v116.vars"], out["pi116.vars"] = day["center"].shape[1], 3 * day["center"].shape[1], 3 * now["center"].shape[1]
    out["v111.vars"], out["pi111.vars"] = out["v131.vars"] - out["v131.metar"], out["pi131.vars"] - out["pi131.metar"]
    doses = json.loads(v132.DOSES.read_text())
    for name, table in (("dose", doses["jour"]), ("dosepi", doses["pi"]), ("large132", membres_v132.STRETCH), ("large133", membres_v133.STRETCH)):
        out.update({f"{name}.{column}.{k}": value for column, values in table.items() for k, value in enumerate(values)})
    out.update({"largeur.arbres": dispersion.ROUNDS, "largeur.feuilles": dispersion.TREES["num_leaves"]})
    return out


class Settings(unittest.TestCase):
    def test_page_says_what_the_code_does(self):
        page = (ROOT / "pages/reglages.html").read_text(encoding="utf-8")
        shown, real = re.findall(r'data-r="([\w.]+)">(.*?)</b>', page), wanted()
        self.assertGreater(len(shown), 80)
        for key, text in shown:
            text = re.sub(r"(?<=\d)\s(?=\d{3}\b)", "", html.unescape(text))
            numbers = [float(number.replace(",", ".")) for number in re.findall(r"\d+(?:,\d+)?", text)]
            np.testing.assert_allclose(numbers, np.atleast_1d(real[key]).astype(float), err_msg=key)
        self.assertEqual(membres_v132.STRETCH["WindStrength"], membres_v133.STRETCH["WindStrength"])


if __name__ == "__main__":
    unittest.main()
