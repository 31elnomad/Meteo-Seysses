"""Range les mois terminés depuis plus de 30 jours : un fichier compressé par mois, joint à la release « archive-stations ».

  python scripts/archive_stations.py preparer DOSSIER           écrit les mois à ranger dans DOSSIER
  python scripts/archive_stations.py retirer DOSSIER CONTROLE   retire du dépôt les mois dont la copie relue (CONTROLE) est identique à DOSSIER
"""
import gzip
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from stations import COLUMNS, OUT

KEEP = 30  # jours gardés sur le site, au moins


def months(now):
    """Mois dont le dernier jour a plus de KEEP jours : {« AAAA-MM » : fichiers}."""
    found = {}
    for path in sorted(OUT.glob("[0-9][0-9][0-9][0-9]/[0-9][0-9]/*.csv")):
        found.setdefault(path.stem[:7], []).append(path)
    limit = (now - timedelta(days=KEEP)).strftime("%Y-%m")
    return {month: paths for month, paths in found.items() if month < limit}


def bundle(paths):
    """Journées mises bout à bout sous un seul en-tête, compressées ; toujours les mêmes octets pour les mêmes relevés."""
    lines = [",".join(COLUMNS)]
    for path in paths:
        head, *rows = path.read_text(encoding="utf-8").splitlines()
        if head != lines[0]:
            raise SystemExit(f"{path.name} : colonnes inattendues.")
        lines += rows
    return gzip.compress(("\n".join(lines) + "\n").encode(), mtime=0)


def main(action, folder, check=None, now=None):
    """Prépare les archives, ou retire les journées bien copiées."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    for month, paths in months(now or datetime.now(timezone.utc)).items():
        name, content = f"stations-{month}.csv.gz", bundle(paths)
        if action == "preparer":
            (folder / name).write_bytes(content)
            print(name, len(content))
            continue
        copy = Path(check) / name
        if not copy.exists() or gzip.decompress(copy.read_bytes()) != gzip.decompress(content):
            raise SystemExit(f"{name} : copie absente ou différente, rien n'est retiré.")
        for path in paths:
            path.unlink()
        print(f"{month} : {len(paths)} journées retirées du site")


if __name__ == "__main__":
    main(*sys.argv[1:])
