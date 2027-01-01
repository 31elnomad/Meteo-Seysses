"""Vigilance Météo-France de la Haute-Garonne, lue dans l'archive officielle de data.gouv.fr (sans clé, à jour en quelques minutes).

data/vigilance/actuelle.json : dernière carte publiée (aujourd'hui et demain), phénomène par phénomène ;
data/vigilance/historique.csv : vigilances passées, en jaune ou plus (une ligne par épisode, heures UTC). Une heure sans
ligne était en vert ; « inconnu » (couleur 0) : aucune carte dans l'archive.

À chaque instant, la couleur retenue est celle de la dernière carte publiée avant cet instant.
Lancer : python scripts/vigilance.py            (nouvelles cartes depuis la dernière connue)
         python scripts/vigilance.py --depuis 2023-06-01   (refait tout l'historique)
"""
import argparse
import csv
import json
import re
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

SOURCE = "https://files.data.gouv.fr/meteofrance/data/vigilance/"
DEPARTMENT = "31"
FOLDER = Path(__file__).resolve().parents[1] / "data" / "vigilance"
PHENOMENA = {"1": "vent", "2": "pluie-inondation", "3": "orages", "4": "crues", "5": "neige-verglas", "6": "canicule",
             "7": "grand froid", "8": "avalanches", "9": "vagues-submersion"}
FIELDS = ["debut", "fin", "phenomene", "couleur"]  # couleur : 1 vert, 2 jaune, 3 orange, 4 rouge


def download(path):
    """Contenu d'un fichier de l'archive, ou None s'il n'existe pas."""
    try:
        with urllib.request.urlopen(SOURCE + path, timeout=30) as answer:
            return answer.read()
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        raise


def read_map(text, folder):
    """Carte officielle -> {carte, publiee, debut, fin, tranches} pour le département ; tranches vertes comprises."""
    product = json.loads(text)["product"]
    periods = sorted(product["periods"], key=lambda period: period["begin_validity_time"])
    slices = []
    for period in periods:
        for domain in period["timelaps"]["domain_ids"]:
            if domain["domain_id"] != DEPARTMENT:
                continue
            for item in domain["phenomenon_items"]:
                # les crues n'ont parfois qu'une couleur, sans heures : elle vaut pour toute la période
                whole = [{"begin_time": period["begin_validity_time"], "end_time": period["end_validity_time"],
                          "color_id": item.get("phenomenon_max_color_id", 1)}]
                for part in item["timelaps_items"] or whole:
                    slices.append({"debut": part["begin_time"], "fin": part["end_time"],
                                   "phenomene": PHENOMENA.get(str(item["phenomenon_id"]), "autre"), "couleur": int(part["color_id"])})
    if not slices:
        raise ValueError(f"{folder} : département {DEPARTMENT} absent de la carte")
    return {"carte": folder, "publiee": product["update_time"], "debut": periods[0]["begin_validity_time"],
            "fin": periods[-1]["end_validity_time"], "tranches": merge(slices)}


def merge(slices):
    """Réunit les tranches qui se suivent, pour un même phénomène et une même couleur."""
    result = []
    for part in sorted(slices, key=lambda part: (part["phenomene"], part["debut"])):
        last = result[-1] if result else None
        if last and last["phenomene"] == part["phenomene"] and last["couleur"] == part["couleur"] and last["fin"] >= part["debut"]:
            last["fin"] = max(last["fin"], part["fin"])
        else:
            result.append(dict(part))
    return sorted(result, key=lambda part: (part["debut"], part["phenomene"]))


def in_force(current, until):
    """Ce qu'une carte a annoncé pour la période où elle était la dernière : de son début jusqu'à `until`, sans le vert."""
    rows = [{**part, "debut": max(part["debut"], current["debut"]), "fin": min(part["fin"], until)}
            for part in current["tranches"] if part["couleur"] >= 2]
    rows = [part for part in rows if part["debut"] < part["fin"]]
    if until > current["fin"]:  # plus aucune carte valable
        rows.append({"debut": current["fin"], "fin": until, "phenomene": "inconnu", "couleur": 0})
    return rows


def write(current, history):
    """Écrit les deux fichiers."""
    FOLDER.mkdir(parents=True, exist_ok=True)
    (FOLDER / "actuelle.json").write_text(json.dumps(current, ensure_ascii=False, indent=1))
    with open(FOLDER / "historique.csv", "w", newline="") as file:
        writer = csv.DictWriter(file, FIELDS, lineterminator="\n")
        writer.writeheader()
        writer.writerows(merge(history))


def advance(current, history, maps):
    """Ajoute des cartes, de la plus ancienne à la plus récente : chacune remplace la précédente à partir de son début."""
    for item in maps:
        if current:
            history = history + in_force(current, item["debut"])
        current = item
    return current, history


def new_maps(last, now):
    """Cartes publiées depuis la dernière connue. Un dossier sans carte ne contient que des bulletins."""
    day = datetime.strptime(last[:10], "%Y/%m/%d")
    maps = []
    while day.date() <= now.date():
        path = f"metropole/{day:%Y/%m/%d}/"
        for time in sorted(set(re.findall(r"\b(\d{6})/", (download(path) or b"").decode("utf-8", "replace")))):
            folder = f"{day:%Y/%m/%d}/{time}"
            if folder > last and (text := download(f"{path}{time}/CDP_CARTE_EXTERNE.json")):
                maps.append(read_map(text, folder))
        day += timedelta(days=1)
    return maps


def rebuild(since):
    """Refait l'historique complet à partir de la liste de toute l'archive."""
    tree = json.loads(download("vigilance-hexagone-tree.json"))
    folders = [f"{y}/{m}/{d}/{t}" for y in tree for m in tree[y] for d in tree[y][m] for t, files in tree[y][m][d].items()
               if "CDP_CARTE_EXTERNE.json" in files and f"{y}-{m}-{d}" >= since]

    def load(folder):
        """Une carte, avec trois essais."""
        for attempt in range(3):
            try:
                return read_map(download(f"metropole/{folder}/CDP_CARTE_EXTERNE.json"), folder)
            except (OSError, ValueError, KeyError, TypeError) as error:
                problem = error
        print(f"{folder} illisible : {problem!r}")
        return None

    with ThreadPoolExecutor(8) as pool:
        maps = [item for item in pool.map(load, sorted(folders)) if item]
    print(f"{len(maps)} cartes lues sur {len(folders)}")
    return advance(None, [], maps)


def main():
    """Ajoute les nouvelles cartes, ou refait tout avec --depuis."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--depuis", help="refait l'historique depuis cette date (AAAA-MM-JJ)")
    args = parser.parse_args()
    if args.depuis:
        write(*rebuild(args.depuis))
        return
    current = json.loads((FOLDER / "actuelle.json").read_text())
    maps = new_maps(current["carte"], datetime.now(timezone.utc))
    if not maps:
        print("pas de nouvelle carte de vigilance")
        return
    with open(FOLDER / "historique.csv") as file:
        history = [{**row, "couleur": int(row["couleur"])} for row in csv.DictReader(file)]
    write(*advance(current, history, maps))
    print(f"{len(maps)} nouvelle(s) carte(s) de vigilance")


if __name__ == "__main__":
    main()
