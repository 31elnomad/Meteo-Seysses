import json,urllib.request,urllib.error,datetime as D
def g(u):
    try:
        with urllib.request.urlopen(u,timeout=40) as r:return json.load(r)
    except urllib.error.HTTPError as e:return {"err":e.code,"txt":e.read()[:200].decode()}
now=D.datetime.now(D.timezone.utc).replace(minute=0,second=0,microsecond=0)
for back in(2,3,8,20,48,24*20):
    run=now-D.timedelta(hours=back)
    for m,v in(("meteofrance_arome_france_hd_15min","temperature_2m,relative_humidity_2m,wind_gusts_10m,precipitation"),("meteofrance_arome_france0025_15min","wind_speed_10m,wind_direction_10m"),("meteofrance_seamless","temperature_2m,wind_speed_10m,wind_direction_10m")):
        d=g(f"https://single-runs-api.open-meteo.com/v1/forecast?latitude=43.5&longitude=1.31&models={m}&timezone=GMT&run={run:%Y-%m-%dT%H:%M}&forecast_days=2&minutely_15={v}")
        if "err" in d: print("ESSAI",run.isoformat()[:13],m,d);continue
        q=d["minutely_15"];print("ESSAI",run.isoformat()[:13],m,"OK",q["time"][0],len(q["time"]),{k:(sum(x is not None for x in w),[x for x in w if x is not None][:6],next((q["time"][i] for i,x in enumerate(w) if x is not None),None)) for k,w in q.items() if k!="time"})
