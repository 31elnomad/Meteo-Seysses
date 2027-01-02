import json,os,urllib.request,urllib.error,re
def get(u,h={},n=None,t=90):
    try:
        with urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'meteo-seysses',**h}),timeout=t) as r:return r.status,dict(r.headers),r.read(n) if n else r.read()
    except urllib.error.HTTPError as e:return e.code,{},e.read()[:300]
    except Exception as e:return 0,{},repr(e).encode()[:300]
s,_,b=get('https://www.data.gouv.fr/api/1/datasets/reanalyses-comephore/')
if s==200:
    d=json.loads(b);R=d['resources'];print('COMEPHORE',len(R),d.get('license'),d['description'][:1500])
    for r in sorted(R,key=lambda r:r['title'])[:3]+sorted(R,key=lambda r:r['title'])[-14:]:print(r['title'],r.get('filesize'),r['last_modified'][:10],r['url'])
else:print(s,b)
base='https://satellite-api.open-meteo.com/v1/archive?latitude=43.5&longitude=1.31&hourly=shortwave_radiation,direct_radiation,terrestrial_radiation&start_date=%s&end_date=%s&models=%s'
for m in ('satellite_radiation_seamless','eumetsat_sarah3','eumetsat_lsa_saf_msg','eumetsat_lsa_saf_iodc','eumetsat_lsa_saf_mtg','dwd_mtg','eumetsat_mtg'):
    for a in ('2023-07-10','2024-07-10','2025-07-10','2026-07-10','2027-01-02'):
        s,_,b=get(base%(a,a,m));
        try:v=json.loads(b)['hourly']['shortwave_radiation'];print(m,a,s,sum(x is not None for x in v),v[8:17])
        except Exception:print(m,a,s,b[:160])
for name in ('MF_OBS','METEOFRANCE_API_KEY'):
    k=os.environ.get(name,'')
    for h in ('apikey',):
        for u in ('DPRadar/v1/mosaiques','DPRadar/v1/mosaiques/METROPOLE/observations','DPRadar/v1/mosaiques/METROPOLE/observations/LAME_D_EAU/produit?maille=1000','DPPaquetRadar/v1/liste-stations','DPPaquetRadar/v1/mosaique/paquet'):
            s,H,b=get('https://public-api.meteofrance.fr/public/'+u,{h:k,'accept':'*/*'},600);print(name,u,s,H.get('Content-Type'),H.get('Content-Length'),H.get('Content-Disposition'),re.sub(rb'[^\x20-\x7e]',b'.',b[:260]))
for u in ('https://s3.waw3-1.cloudferro.com/openradar-24h/?list-type=2&max-keys=5','https://s3.waw3-1.cloudferro.com/openradar-24h/?list-type=2&delimiter=/&max-keys=50'):print(u,get(u)[0],get(u)[2][:900])
