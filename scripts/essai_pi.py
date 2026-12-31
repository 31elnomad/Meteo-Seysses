import json,urllib.request,urllib.error,datetime as D
now=D.datetime.now(D.timezone.utc).replace(minute=0,second=0,microsecond=0)
ok=[]
for back in range(1,40):
    run=now-D.timedelta(hours=back)
    try:
        with urllib.request.urlopen(f"https://single-runs-api.open-meteo.com/v1/forecast?latitude=43.5&longitude=1.31&models=meteofrance_arome_france_hd_15min&timezone=GMT&run={run:%Y-%m-%dT%H:%M}&forecast_days=2&minutely_15=temperature_2m",timeout=20) as r:
            n=sum(x is not None for x in json.load(r)["minutely_15"]["temperature_2m"]);ok.append(f"{run:%d_%H}Z:{n}")
    except urllib.error.HTTPError as e: pass
    except OSError as e: ok.append(f"{run:%d_%H}Z:reseau")
print("ESSAI",ok)
