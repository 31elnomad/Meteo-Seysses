"""Appels à l'API Netatmo : connexion, liste des modules de la station et mesures entre deux dates."""
import os
import time
from datetime import datetime
from zoneinfo import ZoneInfo

import pandas as pd
import requests

PARIS = ZoneInfo("Europe/Paris")

TYPES = {
    "NAMain":    "Pressure",           # station intérieure
    "NAModule1": "Temperature,Humidity",                              # module extérieur
    "NAModule2": "WindStrength,WindAngle,GustStrength,GustAngle",     # anémomètre
    "NAModule3": "Rain",                                              # pluviomètre
    "NAModule4": "Temperature,Humidity,CO2",                          # module intérieur
}

_access_token = None


def get_access_token():
    """Renouvelle le jeton une seule fois par lancement.
    Netatmo renvoie un NOUVEAU refresh token : on l'enregistre dans new_refresh_token.txt,
    à recopier dans la variable REFRESH_TOKEN (sinon l'ancien finit par ne plus marcher)."""
    global _access_token
    if _access_token:
        return _access_token

    payload = {
        "grant_type": "refresh_token",
        "client_id": os.environ["CLIENT_ID"],
        "client_secret": os.environ["CLIENT_SECRET"],
        "refresh_token": os.environ["REFRESH_TOKEN"],
    }
    r = requests.post("https://api.netatmo.com/oauth2/token", data=payload, timeout=30)
    r.raise_for_status()
    tok = r.json()

    new = tok.get("refresh_token")
    if new and new != os.environ["REFRESH_TOKEN"]:
        with open("new_refresh_token.txt", "w") as f:
            f.write(new)
        os.environ["REFRESH_TOKEN"] = new
        print("Nouveau refresh token enregistré dans new_refresh_token.txt "
              "(mets-le dans REFRESH_TOKEN pour le prochain lancement)")

    _access_token = tok["access_token"]
    return _access_token


RETRY_CODES = (429, 500, 502, 503, 504)   # pannes passagères de Netatmo
WAITS = (3, 8, 20, 40)                    # s entre deux essais d'une même requête
MAX_WAIT = 150                            # s d'attente au total par lancement : le suivant part 5 min plus tard
_waited = 0
_stations = None


def netatmo_get(url, headers, params=None):
    """GET avec de nouvelles tentatives si Netatmo est surchargé ou ne répond pas."""
    global _waited
    for wait in (*WAITS, None):
        try:
            r = requests.get(url, headers=headers, params=params, timeout=30)
            if r.status_code not in RETRY_CODES:
                r.raise_for_status()               # une vraie erreur (droits, paramètres) n'est pas réessayée
                return r
            problem = f"répond {r.status_code}"
        except (requests.ConnectionError, requests.Timeout) as error:
            if wait is None or _waited + wait > MAX_WAIT:
                raise
            problem = f"ne répond pas ({type(error).__name__})"
        else:
            if wait is None or _waited + wait > MAX_WAIT:
                r.raise_for_status()
        print(f"Netatmo {problem}, nouvel essai dans {wait} s", flush=True)
        _waited += wait
        time.sleep(wait)


def get_station_data():
    """Station et modules, demandés une seule fois par lancement."""
    global _stations
    if _stations is None:
        headers = {"Authorization": f"Bearer {get_access_token()}"}
        _stations = netatmo_get("https://api.netatmo.com/api/getstationsdata", headers).json()
    return _stations


MODULES = {"NAMain": "Base", "NAModule1": "Thermomètre", "NAModule2": "Anémomètre", "NAModule3": "Pluviomètre"}


def module_states(stations):
    """Pile (%) et signal de chaque module : [(nom, pile ou "", signal ou "")]. Signal radio : 60 excellent, 90 faible."""
    rows = []
    for device in stations["body"]["devices"]:
        for module in (device, *device.get("modules", [])):
            if module.get("type") in MODULES:
                rows.append((MODULES[module["type"]], module.get("battery_percent", ""), module.get("rf_status", module.get("wifi_status", ""))))
    return rows


def to_ts(d):
    """'2026-11-18' ou '2026-11-18 14:30' (heure de Paris) -> secondes UTC."""
    if isinstance(d, str):
        d = datetime.strptime(d, "%Y-%m-%d %H:%M" if " " in d else "%Y-%m-%d")
    return int((d.replace(tzinfo=PARIS) if d.tzinfo is None else d).timestamp())

def windir(table):
    """Remplace les directions en degrés par des lettres (16 secteurs)."""
    # direction du vent en toutes lettres (16 secteurs)
    SECTEURS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
                "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"]
    for c in [c for c in table.columns if c.endswith("WindAngle") or c.endswith("GustAngle")]:
        a = table[c]
        secteur = ((a % 360 + 11.25) // 22.5 % 16)
        table[c] = secteur.map(lambda i: SECTEURS[int(i)] if pd.notna(i) else "")
        table.loc[a < 0, c] = ""
    return table
        
def get_measures_between(start, end, scale="5min"):
    """Toutes les mesures entre `start` et `end` (heure de Paris), pour chaque module.
    scale : "max" (brut, ~5 min), "30min", "1hour", "3hours", "1day".
    Renvoie {nom du module: DataFrame indexé par l'heure de Paris}."""
    t0, t1 = to_ts(start), to_ts(end)
    headers = {"Authorization": f"Bearer {get_access_token()}"}
    devices = get_station_data()["body"]["devices"]

    tables = {}
    for dev in devices:
        modules = [(dev.get("module_name") or dev["type"], dev["type"], None)] + \
          [(m.get("module_name") or m["type"], m["type"], m["_id"]) for m in dev.get("modules", [])]
        for name, mtype, module_id in modules:
            print('ok', name)
            if mtype not in TYPES:
                continue
            types = TYPES[mtype].split(",")
            rows, begin = {}, t0
            while begin < t1:                      # Netatmo renvoie 1024 mesures max par requête
                params = {"device_id": dev["_id"], "scale": scale, "type": TYPES[mtype],
                          "date_begin": begin, "date_end": t1, "limit": 1024, "optimize": "false"}
                if module_id:
                    params["module_id"] = module_id
                r = netatmo_get("https://api.netatmo.com/api/getmeasure", headers, params)
                body = r.json()["body"]
                if not body:
                    break
                rows.update({int(k): v for k, v in body.items()})
                if len(body) < 1024:
                    break                          # tout est arrivé
                begin = max(rows) + 1              # page suivante
                time.sleep(0.3)                    # limite Netatmo : 50 requêtes / 10 s
            if not rows:
                tables[name] = pd.DataFrame(columns=types)
                continue
            df = pd.DataFrame.from_dict(rows, orient="index", columns=types).sort_index()
            df.index = pd.to_datetime(df.index, unit="s", utc=True).tz_convert(PARIS)
            df.index.name = "heure"
            tables[name] = df
            if name in ['NAModule3']:
                tables[name] = tables[name].round(1)
            elif name in ['NAModule2']:
                tables[name] = windir(tables[name])
            print(tables[name])
    return tables
