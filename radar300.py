# COMEPHORE -> carrés de 4 km sur 300 km autour de Seysses, en 1/100 mm (-1 = absent)
import sys,io,tarfile,urllib.request,time,numpy as np,pandas as pd
from rasterio.io import MemoryFile
part=int(sys.argv[1]);months=[f'{p:%Y%m}' for p in pd.period_range('2023-06','2026-10',freq='M').to_timestamp()][part::6]
r0,c0=1157,726
for m in months:
    for k in range(4):
        try:b=urllib.request.urlopen(f'https://meteofrance.s3.sbg.io.cloud.ovh.net/data/synchro_ftp/REANALYSES/COMEPHORE/H_COMEPHORE_{m}.tar',timeout=600).read();break
        except Exception as e:print('>>',m,repr(e));time.sleep(15)
    else:sys.exit(f'{m} absent')
    names=[];G=[]
    for x in tarfile.open(fileobj=io.BytesIO(b)):
        if not x.name.endswith('_RR.gtif'):continue
        with MemoryFile(b[x.offset_data:x.offset_data+x.size]) as f,f.open() as r:a=r.read(1)[r0-300:r0+300,c0-300:c0+300].astype('float32')
        a[a>=65000]=np.nan
        q=a.reshape(150,4,150,4);n=np.isfinite(q).sum((1,3));g=np.nansum(q,(1,3))/np.maximum(n,1)
        names.append(x.name.split('/')[-1][:10]);G.append(np.where(n>=8,np.round(g*10),-1).astype('int16'))
    np.savez_compressed(f'sortie/r4-{m}.npz',heure=np.array(names),g=np.array(G));print('>>',m,len(names),'max mm',np.max(G)/100,'couvert',round(float((np.array(G)>=0).mean()),3),flush=True)
