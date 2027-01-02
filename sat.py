import json,time,urllib.request,numpy as np,pandas as pd
P=[(43.5,1.31)]
for d in (30,60,100,150):
    for a in range(0,360,45):P.append((43.5+d*np.cos(np.radians(a))/111.2,1.31+d*np.sin(np.radians(a))/(111.2*np.cos(np.radians(43.5)))))
la=','.join(f'{p[0]:.3f}' for p in P);lo=','.join(f'{p[1]:.3f}' for p in P);F=[]
def one(a,b,m):
    u=f'https://satellite-api.open-meteo.com/v1/archive?latitude={la}&longitude={lo}&hourly=shortwave_radiation&start_date={a}&end_date={b}&models={m}'
    for k in range(8):
        try:
            d=json.loads(urllib.request.urlopen(u,timeout=180).read());return pd.DataFrame({f's{i}':x['hourly']['shortwave_radiation'] for i,x in enumerate(d)},index=pd.to_datetime(d[0]['hourly']['time']))
        except Exception as e:print('>>',a,m,repr(e)[:150],flush=True);time.sleep(65)
for m,first in (('eumetsat_sarah3','2023-06-15'),('eumetsat_lsa_saf_msg','2025-07-01')):
    F=[]
    for a in pd.date_range(first,'2026-12-28',freq='61D'):
        b=min(a+pd.Timedelta(days=60),pd.Timestamp('2026-12-31'));d=one(f'{a:%Y-%m-%d}',f'{b:%Y-%m-%d}',m)
        if d is not None:F.append(d)
        time.sleep(20)
    D=pd.concat(F);D.to_csv(f'sortie/{m}.csv.gz');print('>>',m,D.shape,D.notna().mean().mean(),D.index[-1])
json.dump(P,open('sortie/points.json','w'))
