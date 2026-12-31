import json,urllib.request,urllib.error
def g(u):
    try:
        with urllib.request.urlopen(u,timeout=40) as r:return json.load(r)
    except urllib.error.HTTPError as e:return {"err":e.code,"txt":e.read()[:200].decode()}
V="cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,temperature_2m,cape,shortwave_radiation"
for m in("meteofrance_arome_france_hd_15min","meteofrance_arome_france0025_15min","meteofrance_seamless"):
    d=g(f"https://api.open-meteo.com/v1/forecast?latitude=43.5&longitude=1.31&models={m}&timezone=GMT&past_minutely_15=8&forecast_minutely_15=28&minutely_15={V}")
    if "err" in d: print("ESSAI",m,d);continue
    q=d["minutely_15"];print("ESSAI",m,q["time"][0],{k:(sum(x is not None for x in v),v[:16]) for k,v in q.items() if k!="time"})
