import sys,io,tarfile,urllib.request,time,numpy as np,pandas as pd
from rasterio.io import MemoryFile
part=int(sys.argv[1]);months=[f'{p:%Y%m}' for p in pd.period_range('2023-06','2026-10',freq='M').to_timestamp()][part::6]
r0,c0,H=1157,726,152;out={}
for m in months:
    for k in range(4):
        try:b=urllib.request.urlopen(f'https://meteofrance.s3.sbg.io.cloud.ovh.net/data/synchro_ftp/REANALYSES/COMEPHORE/H_COMEPHORE_{m}.tar',timeout=600).read();break
        except Exception as e:print('>>',m,repr(e));time.sleep(15)
    t=tarfile.open(fileobj=io.BytesIO(b));names=[];G=[];C=[]
    for x in t:
        if not x.name.endswith('_RR.gtif'):continue
        with MemoryFile(t.extractfile(x).read()) as f,f.open() as r:a=r.read(1)[r0-H:r0+H,c0-H:c0+H].astype('float32')
        a[a>=65000]=np.nan
        with np.errstate(all='ignore'):g=np.nanmean(a.reshape(2*H//4,4,2*H//4,4),axis=(1,3))
        names.append(x.name.split('/')[-1][:10]);G.append(np.where(np.isnan(g),-1,np.round(g*10)).astype('int16'));C.append(np.nanmean(a[H-1:H+2,H-1:H+2]))
    np.savez_compressed(f'sortie/rr-{m}.npz',heure=np.array(names),g=np.array(G),c=np.array(C,'float32'));print('>>',m,len(names),float(np.nansum(C))/10)
