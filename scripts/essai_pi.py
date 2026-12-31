import json,urllib.request,urllib.error,datetime
V="temperature_2m,relative_humidity_2m,pressure_msl,wind_speed_10m,wind_gusts_10m,wind_direction_10m,precipitation"
def g(u):
    try:
        with urllib.request.urlopen(u,timeout=40) as r:return json.load(r)
    except urllib.error.HTTPError as e:return {"err":e.code,"txt":e.read()[:250].decode()}
for m in("meteofrance_arome_france_hd_15min","meteofrance_arome_france0025_15min","meteofrance_arome_france_hd","meteofrance_arome_france","meteofrance_seamless","arome_france_hd_15min"):
    d=g(f"https://api.open-meteo.com/v1/forecast?latitude=43.5&longitude=1.31&models={m}&timezone=GMT&past_minutely_15=8&forecast_minutely_15=28&minutely_15={V}")
    if "err" in d: print(m,d);continue
    q=d["minutely_15"];print(m,"OK",q["time"][0],q["time"][-1])
    for k,v in q.items():
        if k!="time": print("   ",k,sum(x is not None for x in v),"/",len(v),v[:14])
for m in("meteofrance_arome_france_hd_15min","meteofrance_arome_france0025_15min"):
    d=g(f"https://api.open-meteo.com/data/{m}/static/meta.json");print(m,datetime.datetime.fromtimestamp(d["last_run_initialisation_time"],datetime.timezone.utc),datetime.datetime.fromtimestamp(d["last_run_availability_time"],datetime.timezone.utc))
