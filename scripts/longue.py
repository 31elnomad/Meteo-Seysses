"""Prévision à 3 jours (0 à 72 h), réseaux de 0 h et 12 h : la méthode V1.1 prolongée, et ARPEGE.

- data/previsions/longue/AAAA/MM/AAAA-MM-JJ_HH.csv : même régression que scripts/forecast.py, 73 échéances
  (les 25 premières sont celles de la prévision de 24 h déjà publiée) ;
- data/modeles/arpege3j/AAAA/MM/… : passage d'ARPEGE du même réseau (0 h ou 12 h UTC, soit 1 ou 2 h plus tard à Paris).
  Il n'est publié que 5 à 6 h après son départ : le lancement de 6 h ou de 18 h l'ajoute ;
- data/previsions/longue/index.json : émissions disponibles.

Deux réseaux par jour suffisent, et le dépôt reste léger.
Les émissions récentes manquantes sont rattrapées (3 jours), la plus récente d'abord.
Usage : python scripts/longue.py [--days N] [--minutes M]
"""
import argparse
import json
import time
from datetime import datetime

import pandas as pd

import forecast as fc
import modeles

HOURS = 72
SLOTS = (0, 12)  # réseaux
OUT = fc.OUT / "longue"
ARPEGE = modeles.OUT / "arpege3j"


def fetch_arpege(issue):
    """Passage d'ARPEGE du réseau, jusqu'à `issue` + HOURS h, ou None s'il n'est pas encore complet."""
    run = pd.Timestamp(issue)  # même date et même heure, mais en UTC
    start = run.tz_localize("UTC").tz_convert("Europe/Paris").tz_localize(None)
    shift = int((start - issue) / pd.Timedelta(hours=1))
    table = modeles.download(run, modeles.MODELS["arpege"]["id"])
    result = modeles.convert(table, start, HOURS + 1 - shift) if table is not None else None
    if result is not None:
        result["emission"] = issue.strftime("%Y-%m-%d %H:%M")
        result["echeance"] += shift
        result.insert(1, "passage", run.strftime("%Y-%m-%d %H:%M UTC"))
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--days", type=int, default=3, help="jours d'émissions à compléter")
    parser.add_argument("--minutes", type=float, default=4, help="durée maximale")
    args = parser.parse_args()
    issues = sorted((pd.Timestamp(datetime.strptime(p.stem, "%Y-%m-%d_%H"))
                     for p in fc.OUT.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv")), reverse=True)
    if not issues:
        return
    issues = [issue for issue in issues if issue.hour in SLOTS and issue > issues[0] - pd.Timedelta(days=args.days)]
    end = time.monotonic() + 60 * args.minutes
    hourly = fc.load_hourly()
    features = fc.base_features(hourly)
    arpege = True
    for issue in issues:
        if time.monotonic() > end:
            break
        name = fc.forecast_path(issue).relative_to(fc.OUT)
        if not (OUT / name).exists():
            try:
                result = fc.forecast(hourly, features, issue, HOURS + 1)
            except SystemExit as error:  # pas d'observation juste avant l'émission
                print(error)
                continue
            # les 24 premières heures sont celles déjà publiées (des relevés arrivés depuis peuvent changer un dixième)
            published = pd.read_csv(fc.OUT / name)
            if len(published) == fc.POINTS and list(published.columns) == list(result.columns):
                result = pd.concat([published, result.iloc[fc.POINTS:]], ignore_index=True)
            (OUT / name).parent.mkdir(parents=True, exist_ok=True)
            result.to_csv(OUT / name, index=False)
            print(f"3 jours : {name}")
        if arpege and not (ARPEGE / name).exists():
            try:
                result = fetch_arpege(issue)
            except (OSError, ValueError, KeyError) as error:  # panne ou limite d'appels : on réessaiera
                print(f"ARPEGE : arrêt à {issue} ({error})")
                arpege = False
                continue
            if result is not None:
                (ARPEGE / name).parent.mkdir(parents=True, exist_ok=True)
                result.to_csv(ARPEGE / name, index=False)
                print(f"ARPEGE 3 jours : {name}")
    files = sorted(str(p.relative_to(OUT)) for p in OUT.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv"))
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "index.json").write_text(json.dumps(files))


if __name__ == "__main__":
    main()
