"""Prévision V1.3.2, à l'essai : la V1.2.2, corrigée par ce que les METAR apportent.

La V1.3.1 est la V1.1.1 avec les METAR : leur différence est donc l'apport des METAR. On en ajoute une part à la V1.2.2 :
  température, humidité, pression   V1.2.2 + dosage × (V1.3.1 − V1.1.1) ;
  vent, rafales, direction          V1.2.2 : les METAR n'y apportent rien ;
  pluie, risque, nuages et temps    V1.3.1.
Les dosages (un par grandeur et par tranche d'échéances, interpolés entre les deux) sont réglés sur 2026 rejouée. Pour juger la
version, ils sont réglés sur janvier à juin seulement et vérifiés sur juillet à décembre. Rien d'autre n'est appris : une prévision
se calcule dès que les trois autres existent. Elle s'arrête donc avec la V1.2.2 (scripts/forecast_v121.py).

Usage : python scripts/forecast_v132.py            (départs des dernières 24 h qui manquent)
        python scripts/forecast_v132.py --regler   (dosages, prévisions rejouées et scores de 2026)
"""
import json
import sys

import numpy as np
import pandas as pd

import essai_v12 as essai
import essai_v121
import forecast as fc
import forecast_v121 as v121
import forecast_v131 as v131

FOLDER = fc.OUT / "v1-3-2"
DOSES, LATEST, REPLAY, RESULT = FOLDER / "dosages.json", FOLDER / "derniere.json", FOLDER / "rejeu-2026.csv.gz", fc.OUT / "essai-v1-3-2.json"
CORRECTED = ("Temperature", "Humidity", "Pressure")
FROM_V131 = ("Rain", "RainChance", "CloudOctas", "ConvectionChance", "temps")
BANDS = ((0, 6), (7, 12), (13, 24))  # tranches d'échéances (h)
MIDDLE, CHECK = pd.Timestamp("2026-07-01"), pd.Timestamp("2026-07-02")  # fin du réglage, début de la vérification
KEYS = ["emission", "echeance"]


def doses_of(doses, leads, bands):
    """Dosage de chaque échéance : celui de sa tranche au milieu de la tranche, interpolé ailleurs."""
    return np.interp(leads, [(low + high) / 2 for low, high in bands], doses)


def fit(gap, change, leads, bands):
    """Dosages qui réduisent le plus l'erreur (moindres carrés). gap : observé − V1.2.2 ; change : V1.3.1 − V1.1.1."""
    found = []
    for low, high in bands:
        use = (leads >= low) & (leads <= high) & ~np.isnan(gap + change)
        found.append(round(float((gap[use] * change[use]).sum() / (change[use] ** 2).sum()), 3))
    return found


def combine(own, second, metar, doses, leads, bands):
    """V1.3.2, à partir de la V1.1.1, de la V1.2.2 et de la V1.3.1 (mêmes lignes). Les colonnes viennent de la V1.3.1."""
    out = metar.copy()
    for column in ("WindStrength", "GustStrength", fc.WIND_ANGLE):
        out[column] = second[column].to_numpy()
    for column in CORRECTED:
        change = metar[column].to_numpy(dtype=float) - own[column].to_numpy(dtype=float)
        out[column] = np.round(second[column].to_numpy(dtype=float) + doses_of(doses[column], leads, bands) * change, 1)
    out["Humidity"] = out["Humidity"].clip(0, 100)
    return out


def path_of(issue):
    """Fichier de la V1.3.2 pour un départ."""
    return FOLDER / fc.forecast_path(issue).relative_to(fc.OUT)


def run(now):
    """Calcule les départs des dernières 24 h qui manquent, dès que les trois autres versions existent."""
    doses = json.loads(DOSES.read_text())["jour"]
    for issue in fc.departures((now - pd.Timedelta(hours=24)).ceil("h"), now):
        sources = [fc.forecast_path(issue), v121.path_of(issue), v131.path_of(issue)]
        if path_of(issue).exists() or not all(path.exists() for path in sources):
            continue
        own, second, metar = (pd.read_csv(path) for path in sources)
        if not len(own) == len(second) == len(metar) == fc.POINTS:
            continue
        out = combine(own, second, metar, doses, metar["echeance"].to_numpy(), BANDS).assign(calcul=f"{now:%Y-%m-%d %H:%M}")
        path_of(issue).parent.mkdir(parents=True, exist_ok=True)
        out.to_csv(path_of(issue), index=False)
        LATEST.write_text(json.dumps({"emission": f"{issue:%Y-%m-%d %H:%M}", "lignes": json.loads(out.drop(columns=["emission", "calcul"]).to_json(orient="records"))}, separators=(",", ":")))
        print(f"V1.3.2 : {issue:%d/%m %H} h calculée")


# --- réglage et scores sur 2026 ---
def replayed(hourly):
    """Les versions rejouées sur 2026, sur leurs départs communs : {version : tableau}, et les relevés aux mêmes heures."""
    def read(path):
        return pd.read_csv(path, parse_dates=["emission"]).set_index(KEYS)
    tables = {"v111": essai.archive(hourly[hourly.index < "2027-01-01"]).set_index(KEYS), "v116": read(essai_v121.RIDGE), "v122": read(essai_v121.REPLAY), "v131": read(v131.REPLAY)}
    common = sorted(set.intersection(*(set(table.index) for table in tables.values())))
    index = pd.MultiIndex.from_tuples(common, names=KEYS)
    hours = index.get_level_values(0) + pd.to_timedelta(index.get_level_values(1), unit="h")
    return {name: table.loc[index] for name, table in tables.items()}, hourly.reindex(hours)


def doses_from(tables, seen, rows):
    """Dosages réglés sur une partie des lignes."""
    leads = tables["v131"].index.get_level_values(1).to_numpy()
    out = {}
    for column in CORRECTED:
        values = {name: tables[name][column].to_numpy(dtype=float) for name in ("v111", "v122", "v131")}
        gap = np.where(rows, seen[v131.SCORED[column]].to_numpy() - values["v122"], np.nan)
        out[column] = fit(gap, values["v131"] - values["v111"], leads, BANDS)
    return out


def checked(hourly):
    """Prévisions rejouées avec les dosages de janvier à juin : servent à juger la version sur juillet à décembre."""
    tables, seen = replayed(hourly)
    issues, leads = tables["v131"].index.get_level_values(0), tables["v131"].index.get_level_values(1).to_numpy()
    doses = doses_from(tables, seen, issues < MIDDLE)
    return tables | {"v132": combine(tables["v111"], tables["v122"], tables["v131"], doses, leads, BANDS)}, seen, doses


def tune(hourly):
    """Écrit les dosages, les prévisions rejouées et les scores."""
    tables, seen, early = checked(hourly)
    issues, leads = tables["v131"].index.get_level_values(0), tables["v131"].index.get_level_values(1).to_numpy()
    doses = doses_from(tables, seen, np.ones(len(leads), dtype=bool))
    FOLDER.mkdir(parents=True, exist_ok=True)
    known = json.loads(DOSES.read_text()) if DOSES.exists() else {}
    DOSES.write_text(json.dumps({**known, "jour": doses, "jour_janvier_juin": early}, indent=1))
    combine(tables["v111"], tables["v122"], tables["v131"], doses, leads, BANDS).to_csv(REPLAY, date_format="%Y-%m-%d %H:%M", compression={"method": "gzip", "mtime": 0})
    late, weeks = issues >= CHECK, ((issues - CHECK).days // 7).to_numpy()
    content = {"departs": int(late.sum() // fc.POINTS), "variables": {}, "gains": {}}
    for column, key in v131.SCORED.items():
        errors = {name: table[column].to_numpy(dtype=float) - seen[key].to_numpy() for name, table in tables.items()}
        errors = {name: np.where(np.isnan(sum(errors.values())), np.nan, error) for name, error in errors.items()}
        content["variables"][column], content["gains"][column] = {}, {}
        for group, (low, high) in v131.GROUPS.items():
            rows = late & (leads >= low) & (leads <= high)
            content["variables"][column][group] = {name: round(essai.rmse(error[rows]), 3) for name, error in errors.items()}
            content["gains"][column][group] = [round(100 * (1 - essai.rmse(errors["v132"][rows]) / essai.rmse(errors["v122"][rows])), 1), *essai.spread(errors["v122"][rows], errors["v132"][rows], weeks[rows])]
    RESULT.write_text(json.dumps(content, separators=(",", ":"), allow_nan=False))
    return content


def main():
    """Prévision ou réglage, selon l'option."""
    if "--regler" in sys.argv:
        print(json.dumps(tune(fc.load_hourly())))
    else:
        run(pd.Timestamp.now("Europe/Paris").tz_localize(None))


if __name__ == "__main__":
    main()
