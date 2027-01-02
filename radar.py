import sys,io,tarfile,urllib.request,time,numpy as np,pandas as pd
from rasterio.io import MemoryFile
part=int(sys.argv[1]);months=[f'{p:%Y%m}' for p in pd.period_range('2023-06','2026-10',freq='M').to_timestamp()][part::6]
r0,c0=1157,726
def mean(a,n):
    k=a.shape[0]//n
    with np.errstate(all='ignore'):g=np.nanmean(a.reshape(k,n,k,n),axis=(1,3))
    return np.where(np.isnan(g),-1,np.round(g*10)).astype('int16')
for m in months:
    for k in range(4):
        try:b=urllib.request.urlopen(f'https://meteofrance.s3.sbg.io.cloud.ovh.net/data/synchro_ftp/REANALYSES/COMEPHORE/H_COMEPHORE_{m}.tar',timeout=600).read();break
        except Exception as e:print('>>',m,repr(e));time.sleep(15)
    t=tarfile.open(fileobj=io.BytesIO(b));names=[];F=[];G=[];C=[]
    for x in t:
        if not x.name.endswith('_RR.gtif'):continue
        with MemoryFile(t.extractfile(x).read()) as f,f.open() as r:a=r.read(1)[r0-300:r0+300,c0-300:c0+300].astype('float32')
        a[a>=65000]=np.nan
        names.append(x.name.split('/')[-1][:10]);F.append(mean(a[148:452,148:452],4));G.append(mean(a,12));C.append(np.nanmean(a[299:302,299:302]))
    np.savez_compressed(f'sortie/rr-{m}.npz',heure=np.array(names),fin=np.array(F),loin=np.array(G),c=np.array(C,'float32'));print('>>',m,len(names),round(float(np.nansum(C))/10,1),'couvert',round(float((np.array(G)>=0).mean()),2))
