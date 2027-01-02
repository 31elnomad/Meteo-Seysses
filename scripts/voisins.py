"""Ce que voient les stations Météo-France proches (moins de 50 km) et les aérodromes (METAR, moins de 300 km), pour la V1.3.3 et sa PI.

Deux sources pour les stations, mises à la même forme : l'historique horaire de data.gouv.fr (pour apprendre) et les relevés à 6 minutes de
data/stations/ (pour prévoir). Aux heures rondes, ce sont les mêmes valeurs.
Variables calculées, une ligne par départ (UTC) :
  stations    écart de température et de point de rosée avec la nôtre, vent, rafale et pluie de chacune ; évolutions moyennes par secteur ;
  aérodromes  écart de température et de pression avec la nôtre, leurs évolutions sur 3 h, vent, pluie et nuages.

Usage : python scripts/voisins.py DOSSIER   (télécharge l'historique des stations dans DOSSIER/stations-historique.csv.gz)
"""
import json
import re
import sys
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

import essai_v121
import forecast_v131 as v131
import stations as source

HOUR = pd.Timedelta(hours=1)
LATE = ["32147001", "31037002"]  # Gimont et Avignonet : reçues après 30 min, on prend l'heure d'avant
GUST = 1.07  # la rafale des fichiers horaires dépasse de 7 % la plus forte des rafales à 6 min
HISTORY = "stations-historique.csv.gz"
DATASET = "https://www.data.gouv.fr/api/1/datasets/donnees-climatologiques-de-base-horaires/"
DEPARTMENTS = ("09", "11", "31", "32", "81", "82")
SINCE = 2023061800
SECTORS = {"nord": 0, "est": 90, "sud": 180, "ouest": 270}
FIELDS = ["T", "D", "W", "A", "X", "R", "P"]  # température, point de rosée, vent, direction, rafale, pluie de l'heure, pression
CHANGES = [*v131.LEVELS, *(f"d{hours}{name}" for name, hours in v131.CHANGES)]


# --- relevés des stations ---
def download(folder):
    """Historique horaire des stations du rayon depuis juin 2023, un seul fichier."""
    def get(url):
        return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Meteo-Seysses (github.com/31elnomad/Meteo-Seysses)"}), timeout=120)
    known, frames = {row["station"] for row in source.read(source.OUT / "stations.csv") if row["dernier"]}, []
    for resource in json.load(get(DATASET))["resources"]:
        found = re.search(r"H_(\d+)_.*?\d{4}-(\d{4})\.csv\.gz", resource["url"])
        if not found or found[1] not in DEPARTMENTS or int(found[2]) < SINCE // 10 ** 6:
            continue
        for part in pd.read_csv(get(resource["url"]), sep=";", compression="gzip", dtype={"NUM_POSTE": str}, chunksize=300000):
            part = part.rename(columns=str.strip)
            part = part[part["NUM_POSTE"].isin(known) & (part["AAAAMMJJHH"] >= SINCE)]
            frames.append(part[["NUM_POSTE", "AAAAMMJJHH", "RR1", "FF", "DD", "FXI", "T", "U", "TD", "PMER"]])
    table = pd.concat(frames).drop_duplicates(["NUM_POSTE", "AAAAMMJJHH"]).sort_values(["NUM_POSTE", "AAAAMMJJHH"])
    table.to_csv(Path(folder) / HISTORY, index=False)
    print(table.groupby("NUM_POSTE")["AAAAMMJJHH"].agg(["count", "max"]))


def history(folder):
    """Historique -> {grandeur : tableau heures (UTC) x stations}, en °C, km/h, mm et hPa."""
    table = pd.read_csv(Path(folder) / HISTORY, dtype={"NUM_POSTE": str})
    table["time"] = pd.to_datetime(table["AAAAMMJJHH"].astype(str), format="%Y%m%d%H", utc=True)
    dew = table["TD"].fillna(essai_v121.dew_point(table["T"], table["U"]))
    table = table.assign(station=table["NUM_POSTE"], D=dew, W=3.6 * table["FF"], A=table["DD"], X=3.6 * table["FXI"], R=table["RR1"], P=table["PMER"])
    return grid(table)


def live(days=4):
    """Derniers relevés à 6 minutes, ramenés à l'heure : valeur de l'heure ronde, pluie et rafale de l'heure écoulée."""
    paths = sorted(source.OUT.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))[-days:]
    raw = pd.concat([pd.read_csv(path, dtype={"station": str}) for path in paths], ignore_index=True)
    raw["time"] = pd.to_datetime(raw["time"].str.rstrip("Z"), utc=True)
    past = raw.assign(time=raw["time"].dt.ceil("h")).groupby(["station", "time"])
    table = raw[raw["time"] == raw["time"].dt.floor("h")].rename(columns={"Temperature": "T", "DewPoint": "D", "WindStrength": "W", "WindAngle": "A", "Pressure": "P"})
    table = table.set_index(["station", "time"])[["T", "D", "W", "A", "P"]]
    table["R"] = past["Rain"].sum(min_count=8).round(1)
    table["X"] = GUST * past["GustStrength"].max()
    return grid(table.reset_index())


def grid(table):
    """Un tableau par grandeur, une ligne par heure sans trou."""
    hours = pd.date_range(table["time"].min(), table["time"].max(), freq="h")
    return {name: table.pivot(index="time", columns="station", values=name).reindex(hours).astype(float) for name in FIELDS}


# --- variables ---
def near_inputs(tables, issues, own, places):
    """Variables des stations. `own` : nos T, D et P à chaque départ ; `places` : stations.csv, dans l'ordre appris."""
    names = list(places["station"])
    hours = pd.date_range(issues.min() - 30 * HOUR, issues.max(), freq="h")
    found = {}
    for name in FIELDS:
        table = tables[name].reindex(index=hours, columns=names)
        for late in LATE:
            if late in names:
                table[late] = table[late].shift(1)
        found[name] = table
    held = {name: found[name].ffill(limit=3) for name in ("T", "D", "W", "A", "X", "P")}
    rain, out = found["R"], {}
    angle = places.set_index("station")["direction"].astype(float)
    wind = list(places.loc[places["vent"].astype(bool), "station"])
    for station in names:
        out[f"T{station}"], out[f"R{station}"] = held["T"][station], np.log1p(rain[station].fillna(0))
    for station in wind:
        turn = np.radians(held["A"][station])
        out[f"D{station}"] = held["D"][station]
        out[f"U{station}"], out[f"V{station}"], out[f"X{station}"] = held["W"][station] * np.sin(turn), held["W"][station] * np.cos(turn), held["X"][station]
    three = rain.fillna(0).rolling(3, min_periods=1).sum()
    wet = (rain >= 0.2).astype(float)
    groups = {name: [s for s in names if (angle[s] - middle + 45) % 360 < 90] for name, middle in SECTORS.items()} | {"tous": names}
    for name, inside in groups.items():
        mean = held["T"][inside].mean(axis=1)
        out[f"T1{name}"], out[f"T3{name}"] = mean.diff(1), mean.diff(3)
        out[f"R3{name}"], out[f"part{name}"] = np.log1p(three[inside].mean(axis=1)), wet[inside].mean(axis=1)
    pressure = held["P"].mean(axis=1)
    out["P1"], out["P3"], out["P"] = pressure.diff(1), pressure.diff(3), pressure
    out["Rmax"], out["part3"] = np.log1p(rain.max(axis=1)), (three >= 0.2).astype(float).mean(axis=1)
    out = pd.DataFrame(out).reindex(issues)
    for station in names:
        out[f"T{station}"] -= own["T"]
    for station in wind:
        out[f"D{station}"] -= own["D"]
    out["P"] -= own["P"]
    return out


def far_inputs(messages, when, own, airports):
    """Variables des METAR, lus à `when` (un instant par départ)."""
    values, out = v131.airports(messages, when, airports).reshape(len(when), len(airports), -1), {}
    for k, name in enumerate(airports):
        one = dict(zip(CHANGES, values[:, k].T))
        out[f"{name}T"], out[f"{name}P"] = one["T"] - own["T"], one["P"] - own["P"]
        out.update({f"{name}{key}": one[key] for key in ("U", "V", "R", "N", "d3P", "d3T")})
    known = ~np.isnan(values)
    for name in ("CB", "R", "N"):
        k = CHANGES.index(name)
        out[f"tous{name}"] = np.where(known[:, :, k].any(axis=1), np.nansum(values[:, :, k], axis=1) / np.maximum(known[:, :, k].sum(axis=1), 1), np.nan)
    return pd.DataFrame(out)


def inputs(tables, messages, issues, when, own, places, airports):
    """Toutes les variables, aérodromes puis stations ; un trou reste vide."""
    far, near = far_inputs(messages, when, own, airports), near_inputs(tables, issues, own, places)
    return pd.concat([far.set_axis(issues), near], axis=1).astype("float32")


def complete(messages, when):
    """Aérodromes assez présents pour servir."""
    return [name for name, one in messages.groupby("station")
            if (v131.latest(one[~one.index.duplicated(keep="last")][v131.LEVELS], when).notna().mean() >= v131.COMPLETE).all()]


def nearby(tables):
    """Stations utilisables, de la plus proche à la plus lointaine : nom, direction, et si elles mesurent le vent."""
    table = pd.DataFrame(source.read(source.OUT / "stations.csv"))
    table = table[table["station"].isin([s for s in tables["T"] if tables["T"][s].notna().mean() > v131.COMPLETE])]
    return table.assign(vent=[bool(tables["W"][s].notna().mean() > v131.COMPLETE) for s in table["station"]]).reset_index(drop=True)


if __name__ == "__main__":
    download(sys.argv[1])
