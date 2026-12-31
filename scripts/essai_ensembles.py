"""Essai temporaire : accès aux ensembles de Météo-France. N'affiche jamais la clé."""
import os
import re
import time
import urllib.error
import urllib.request

KEY = os.environ.get("METEOFRANCE_API_KEY", "").strip()
BASE = "https://public-api.meteofrance.fr/public"
print("clé présente :", bool(KEY), "| longueur :", len(KEY))


def get(path, show=300):
    request = urllib.request.Request(f"{BASE}/{path}", headers={"apikey": KEY})
    start = time.time()
    try:
        with urllib.request.urlopen(request, timeout=90) as response:
            body, code, headers = response.read(), response.status, dict(response.headers)
    except urllib.error.HTTPError as error:
        body, code, headers = error.read(), error.code, dict(error.headers)
    except OSError as error:
        print("  échec", path[:110], error)
        return None, b""
    limits = {k: v for k, v in headers.items() if "limit" in k.lower() or "quota" in k.lower() or "retry" in k.lower()}
    print(f"  {code} {len(body)} o {time.time() - start:.1f}s {path[:170]} {limits}")
    if code != 200:
        print("   ", body[:show].decode("utf-8", "replace").replace("\n", " ").replace(KEY or "\0", "***"))
    return code, body


import concurrent.futures as cf
from collections import Counter
S = "pearome/1.0/wcs/MF-NWP-HIGHRES-PEARO{m}-0025-FRANCE-WCS"
T = "TEMPERATURE__SPECIFIC_HEIGHT_LEVEL_ABOVE_GROUND___2026-12-31T09.00.00Z"
jobs = [(m, h) for h in range(12, 24) for m in range(25)]
def one(job):
    m, h = job
    r = urllib.request.Request(f"{BASE}/{S.format(m='%03d' % m)}/GetCoverage?service=WCS&version=2.0.1&coverageid={T}&subset=time(2026-12-31T{h}:00:00Z)&subset=height(2)&subset=long(1.2,1.4)&subset=lat(43.4,43.6)&format=application%2Fwmo-grib", headers={"apikey": KEY})
    try:
        with urllib.request.urlopen(r, timeout=60) as x:
            return x.status, x.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except OSError as e:
        return "refus réseau", b""
done, k = [], 0
for minute, workers in enumerate((1, 1, 3, 3, 8)):
    time.sleep(61 - time.time() % 60)  # début de la minute suivante
    start, codes = time.time(), Counter()
    with cf.ThreadPoolExecutor(workers) as pool:
        while time.time() - start < 50 and k < len(jobs):
            batch = jobs[k:k + workers]
            out = list(pool.map(one, batch))
            codes.update(c for c, _ in out)
            for (c, b) in out:
                if c == 200 and not done:
                    import base64; print('exemple', base64.b64encode(b).decode())
            done += [j for j, (c, _) in zip(batch, out) if c == 200]
            if any(c == 429 for c, _ in out):
                print('   refus :', next(b for c, b in out if c == 429)[-190:]); break
            k += workers
    print(f"minute {minute}, {workers} à la fois : {dict(codes)} en {time.time() - start:.0f} s")
print("réussis :", len(done), done[:30])
