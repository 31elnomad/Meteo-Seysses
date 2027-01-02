import urllib.request,tarfile,io,gzip
u='https://meteofrance.s3.sbg.io.cloud.ovh.net/data/synchro_ftp/REANALYSES/COMEPHORE/H_COMEPHORE_202310.tar'
b=urllib.request.urlopen(u,timeout=300).read();t=tarfile.open(fileobj=io.BytesIO(b));m=t.getmembers()
print('>>',len(b),len(m),[(x.name,x.size) for x in m[:6]])
f=[x for x in m if x.isfile()];x=f[0];d=t.extractfile(x).read();print('>>',d[:120])
if x.name.endswith(('.tar','.tar.gz','.tgz')):
    t2=tarfile.open(fileobj=io.BytesIO(d));m2=t2.getmembers();print('>>',len(m2),[(y.name,y.size) for y in m2[:6]]);x=[y for y in m2 if y.isfile()][0];d=t2.extractfile(x).read();print('>>',d[:120])
if d[:2]==b'\x1f\x8b':d=gzip.decompress(d);print('>> gz',d[:200])
open('x.bin','wb').write(d)
import rasterio
try:
    with rasterio.open('x.bin') as r:
        print('>>',r.profile,r.crs,r.tags(),r.bounds)
        from rasterio.warp import transform
        X,Y=transform('EPSG:4326',r.crs,[1.31],[43.5]);print('>>',X,Y,r.index(X[0],Y[0]));a=r.read(1);print('>>',a.shape,a.dtype,a.min(),a.max(),(a>0).mean())
except Exception as e:print('>>',repr(e))
