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


CASES = [("pearome/1.0/wcs/MF-NWP-HIGHRES-PEARO{m}-0025-FRANCE-WCS", ("001", "000", "")),
         ("pearpege/1.0/wcs/MF-NWP-GLOBAL-PEARP{m}-01-EUROPE-WCS", ("001", "000", "")),
         ("pearpege/1.0/wcs/MF-NWP-GLOBAL-PEARP{m}-025-GLOBE-WCS", ("001", "000"))]
for pattern, members in CASES:
    for member in members:
        service = pattern.format(m=member)
        print("==", service)
        code, body = get(f"{service}/GetCapabilities?service=WCS&version=2.0.1&language=fre")
        if code != 200:
            continue
        ids = re.findall(r"CoverageId>([^<]+)<", body.decode("utf-8", "replace"))
        runs = sorted({re.search(r"___(\d{4}-\d\d-\d\dT[\d.]+Z)", i).group(1) for i in ids if "___" in i})
        print("  runs :", runs[-6:], "| couvertures :", len(ids))
        last = [i for i in ids if runs and runs[-1] in i]
        for i in last:
            print("   ", i)
        wanted = [i for i in last if i.startswith("TEMPERATURE__SPECIFIC_HEIGHT")][:1]
        for cover in wanted:
            code, body = get(f"{service}/DescribeCoverage?service=WCS&version=2.0.1&coverageid={cover}")
            text = body.decode("utf-8", "replace")
            print("   ", re.sub(r"\s+", " ", text)[:3500])
            run = re.search(r"___(\d{4}-\d\d-\d\d)T(\d\d)", cover)
            stamp = f"{run.group(1)}T{run.group(2)}:00:00Z"
            for extra in ("&subset=long(1.2,1.4)&subset=lat(43.4,43.6)", "&subset=long(1.3)&subset=lat(43.5)", ""):
                for when in (f"&subset=time({stamp})", "&subset=time(10800)"):
                    code, body = get(f"{service}/GetCoverage?service=WCS&version=2.0.1&coverageid={cover}{when}&subset=height(2){extra}&format=application%2Fwmo-grib")
                    if code == 200:
                        print("     début :", body[:4], "messages GRIB :", body.count(b"GRIB"))
                        break
        break
