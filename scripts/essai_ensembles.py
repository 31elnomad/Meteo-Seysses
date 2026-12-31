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


print("== quota et découpage, PE-AROME")
S = "pearome/1.0/wcs/MF-NWP-HIGHRES-PEARO{m}-0025-FRANCE-WCS"
T = "TEMPERATURE__SPECIFIC_HEIGHT_LEVEL_ABOVE_GROUND___2026-12-31T09.00.00Z"
forms = ["&subset=time(2026-12-31T12:00:00Z)&subset=height(2)&subset=long(1.2,1.4)&subset=lat(43.4,43.6)",
         "&subset=time(10800)&subset=height(2)&subset=long(1.2,1.4)&subset=lat(43.4,43.6)",
         "&subset=time(2026-12-31T12:00:00Z)&subset=height(2)&subset=long(1.3)&subset=lat(43.5)",
         "&subset=time(2026-12-31T12:00:00Z,2026-12-31T18:00:00Z)&subset=height(2)&subset=long(1.2,1.4)&subset=lat(43.4,43.6)",
         "&subset=height(2)&subset=long(1.2,1.4)&subset=lat(43.4,43.6)"]
wait = 0
for form in forms:
    for attempt in range(6):
        code, body = get(f"{S.format(m='001')}/GetCoverage?service=WCS&version=2.0.1&coverageid={T}{form}&format=application%2Fwmo-grib", 700)
        if code == 200:
            print("     ", form, "->", body[:4], "messages", body.count(b"GRIB"))
            break
        time.sleep(20)
print("== rafale d'appels : combien passent ?")
import concurrent.futures as cf
def one(k):
    r = urllib.request.Request(f"{BASE}/{S.format(m='%03d' % (k % 25))}/GetCoverage?service=WCS&version=2.0.1&coverageid={T}&subset=time(2026-12-31T{12 + k // 25}:00:00Z)&subset=height(2)&subset=long(1.2,1.4)&subset=lat(43.4,43.6)&format=application%2Fwmo-grib", headers={"apikey": KEY})
    try:
        with urllib.request.urlopen(r, timeout=60) as x:
            return x.status, len(x.read())
    except urllib.error.HTTPError as e:
        return e.code, 0
    except OSError as e:
        return str(e)[:40], 0
for workers in (1, 4):
    time.sleep(60)
    t = time.time()
    with cf.ThreadPoolExecutor(workers) as pool:
        out = list(pool.map(one, range(60)))
    from collections import Counter
    print(workers, "en parallèle :", Counter(c for c, _ in out), "en", round(time.time() - t, 1), "s", [n for _, n in out[:6]])
