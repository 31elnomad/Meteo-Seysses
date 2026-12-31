"""Ensemble PE-AROME (Météo-France) à Seysses : 25 scénarios de température, une échéance toutes les 3 h.

Un fichier par réseau (3, 9, 15 et 21 h UTC) : data/modeles/pe-arome/AAAA/MM/AAAA-MM-JJ_HHZ.json, avec les heures
en heure de Paris et, pour chaque échéance, la valeur de chaque scénario. index.json donne la liste des réseaux.
Chaque valeur demande un appel, et le service en accepte une cinquantaine par minute : on attend la minute suivante
dès qu'il refuse. La clé vient de la variable d'environnement METEOFRANCE_API_KEY ; elle n'est jamais affichée.

Usage : python scripts/ensembles.py [--minutes M] [--runs N]
"""
import argparse
import json
import os
import time
import urllib.error
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import eccodes
import numpy as np
import pandas as pd

OUT = Path(__file__).resolve().parent.parent / "data" / "modeles" / "pe-arome"
API = "https://public-api.meteofrance.fr/public/pearome/1.0/wcs/MF-NWP-HIGHRES-PEARO{member:03d}-0025-FRANCE-WCS/GetCoverage"
LAT, LON = 43.50, 1.31  # Seysses (approximatif)
MEMBERS = 25  # contrôle et 24 scénarios perturbés
MIN_MEMBERS = 15  # en dessous, le réseau n'est pas enregistré
LEADS = range(3, 37, 3)  # h
DELAY = 4  # h : délai au bout duquel un réseau est supposé publié
WORKERS = 3
VARIABLES = {"Temperature": ("TEMPERATURE__SPECIFIC_HEIGHT_LEVEL_ABOVE_GROUND", "&subset=height(2)", lambda v: v - 273.15)}


def value(message):
    """Valeur au point de grille le plus proche de la station."""
    handle = eccodes.codes_new_from_message(message)
    try:
        return eccodes.codes_grib_find_nearest(handle, LAT, LON)[0].value
    finally:
        eccodes.codes_release(handle)


def fetch(run, member, lead, column, key):
    """(statut, valeur) d'un champ découpé autour de la station."""
    cover, extra, convert = VARIABLES[column]
    valid = run + pd.Timedelta(hours=lead)
    url = (f"{API.format(member=member)}?service=WCS&version=2.0.1&coverageid={cover}___{run:%Y-%m-%dT%H.00.00Z}"
           f"&subset=time({valid:%Y-%m-%dT%H:00:00Z}){extra}&subset=long({LON - 0.05:.2f},{LON + 0.05:.2f})"
           f"&subset=lat({LAT - 0.05:.2f},{LAT + 0.05:.2f})&format=application%2Fwmo-grib")
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"apikey": key}), timeout=60) as response:
            body = response.read()
        return (200, round(float(convert(value(body))), 1)) if body[:4] == b"GRIB" else (404, None)
    except urllib.error.HTTPError as error:
        return error.code, None
    except OSError:  # connexion refusée ou coupée : fréquent, on réessaie
        return 0, None


def download(run, key, end, members=MEMBERS):
    """{variable: [échéance][scénario]} avec les scénarios reçus en entier, ou None s'il y en a moins de MIN_MEMBERS.
    On avance scénario par scénario : si le temps manque, ceux déjà complets sont gardés."""
    todo = [(member, lead, column) for member in range(members) for column in VARIABLES for lead in LEADS]
    found, tries, seen, shown = {}, Counter(), Counter(), time.monotonic()
    with ThreadPoolExecutor(WORKERS) as pool:
        while todo and time.monotonic() < end:
            batch, todo = todo[:WORKERS], todo[WORKERS:]
            results = list(pool.map(lambda job: fetch(run, *job, key), batch))
            codes = [status for status, _ in results]
            seen.update(codes)
            again = []
            for job, (status, number) in zip(batch, results):
                if status == 200:
                    found[job] = number
                    continue
                tries[job] += status not in (0, 429)  # refus réseau et quota : on insiste ; autre erreur : 5 essais
                if tries[job] < 5:
                    again.append(job)
            todo = again + todo
            if 401 in codes or 403 in codes:
                raise SystemExit("PE-AROME : clé refusée ou abonnement manquant.")
            if not found and seen[404] > 20:
                print(f"{run:%d/%m %H} UTC : pas encore publié", flush=True)
                return None
            if time.monotonic() - shown > 60:
                shown = time.monotonic()
                print(f"  {run:%d/%m %H} UTC : {len(found)} valeurs reçues, réponses {dict(seen)}", flush=True)
            if 429 in codes:
                time.sleep(61 - time.time() % 60)
            elif 0 in codes:
                time.sleep(0.3)
    whole = [member for member in range(members) if all((member, lead, column) in found for lead in LEADS for column in VARIABLES)]
    print(f"{run:%d/%m %H} UTC : {len(whole)} scénarios complets, réponses {dict(seen)}", flush=True)
    if len(whole) < min(MIN_MEMBERS, members):
        return None
    return {column: [[found[(member, lead, column)] for member in whole] for lead in LEADS] for column in VARIABLES}


def paris(moment):
    return moment.tz_localize("UTC").tz_convert("Europe/Paris").strftime("%Y-%m-%d %H:%M")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--minutes", type=float, default=30)
    parser.add_argument("--runs", type=int, default=2, help="nombre de réseaux récents à compléter")
    parser.add_argument("--members", type=int, default=MEMBERS, help="nombre de scénarios (moins pour un essai)")
    args = parser.parse_args()
    key = os.environ.get("METEOFRANCE_API_KEY", "").strip()
    if not key:
        raise SystemExit("METEOFRANCE_API_KEY n'est pas définie.")
    end = time.monotonic() + 60 * args.minutes
    now = pd.Timestamp(datetime.now(timezone.utc)).tz_localize(None)
    last = (now - pd.Timedelta(hours=DELAY + 3)).floor("6h") + pd.Timedelta(hours=3)
    for run in (last - pd.Timedelta(hours=6 * back) for back in range(args.runs)):
        path = OUT / f"{run:%Y}" / f"{run:%m}" / f"{run:%Y-%m-%d_%H}Z.json"
        if path.exists():
            continue
        start = time.monotonic()
        values = download(run, key, end, args.members)
        if values is None:
            continue
        content = {"depart": paris(run), "heures": [paris(run + pd.Timedelta(hours=lead)) for lead in LEADS], **values}
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(content, separators=(",", ":")))
        print(f"{path.name} : {np.size(values['Temperature'])} valeurs en {(time.monotonic() - start) / 60:.0f} min")
    files = sorted(OUT.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.json"))
    if files:
        (OUT / "index.json").write_text(json.dumps([[json.loads(p.read_text())["depart"], str(p.relative_to(OUT))] for p in files]))


if __name__ == "__main__":
    main()
