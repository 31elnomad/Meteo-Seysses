import json,urllib.request,urllib.parse
def get(u):
    try:
        with urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'meteo-seysses','Accept':'application/json'}),timeout=60) as r:return json.loads(r.read())
    except Exception as e:
        b=getattr(e,'read',lambda:b'')()[:200];return repr(e)+str(b)
S='https://api.eumetsat.int/data/search-products/1.0.0/os?format=json&c=3&pi='
c=get('https://api.eumetsat.int/data/browse/1.0.0/collections?format=json')
ids=[]
if isinstance(c,dict):
    for l in c.get('links',[]):
        t=l.get('title','');h=urllib.parse.unquote(l.get('href',''))
        if any(w in (t+h).lower() for w in ('cloud top','cth','ctth','cloud mask','clm','optimal cloud')) and ('MSG' in h or '0665' in h or '0678' in h or '0684' in h or 'MTG' in t or 'FCI' in t or 'SEVIRI' in t or '0' in h):
            i=h.split('/collections/')[-1].split('?')[0];ids.append(i);print('>>',i,t[:90])
else:print('>>',c)
for i in ids or ['EO:EUM:DAT:MSG:CTH','EO:EUM:DAT:MSG:CLM','EO:EUM:DAT:0681','EO:EUM:DAT:0684','EO:EUM:DAT:0678']:
    for a in ('2023-07-10','2025-07-10','2026-12-20'):
        d=get(S+urllib.parse.quote(i,safe='')+f'&dtstart={a}T10:00:00Z&dtend={a}T11:00:00Z')
        if isinstance(d,dict):
            p=d.get('properties',{});print('>>',i,a,'n/h',p.get('totalResults'),[(f['properties'].get('productInformation',{}).get('size'),f['properties'].get('date','')[:16]) for f in d.get('features',[])][:2])
        else:print('>>',i,a,d[:160])
