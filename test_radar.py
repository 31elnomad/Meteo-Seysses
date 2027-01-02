import sys,glob;sys.path.insert(0,'scripts')
import numpy as np,pandas as pd,lightgbm as lgb
from concurrent.futures import ProcessPoolExecutor
import forecast as fc,essai_v121 as v,forecast_v133 as n,forecast_v131 as m,voisins
P=lambda *a:print('>>',*a,flush=True)
h=fc.load_hourly();h=v.regular(h[h.index<'2026-11-01'])
# --- radar
Z=[np.load(f) for f in sorted(glob.glob('rr/**/rr-*.npz',recursive=True))]
name=np.concatenate([z['heure'] for z in Z]);t=pd.to_datetime([s[:8] for s in name],utc=True)+pd.to_timedelta([int(s[8:]) for s in name],unit='h')
F=np.concatenate([z['fin'] for z in Z]);G=np.concatenate([z['loin'] for z in Z]);c=pd.Series(np.concatenate([z['c'] for z in Z])/10.,t)
utc=n.moments(h.index) # début de l'heure, UTC
best={}
for lag in (-2,-1,0,1,2):
    x=c.reindex(utc+pd.Timedelta(hours=lag)).to_numpy();g=~np.isnan(x)&h['R'].notna().to_numpy();best[lag]=round(float(np.corrcoef(np.log1p(x[g]),np.log1p(h['R'].to_numpy()[g]))[0,1]),3)
P('corrélation selon le décalage',best);lag=max(best,key=best.get)
pos=pd.Index(t).get_indexer(utc+pd.Timedelta(hours=lag));have=pos>=0;P('heures avec radar',have.mean())
x=c.to_numpy()[pos];g=have&h['R'].notna().to_numpy();P('pluie totale station / radar',h['R'].to_numpy()[g].sum(),x[g].sum(),'accord pluie>=0.1',((x[g]>=.1)&(h['R'].to_numpy()[g]>=.1)).sum()/(h['R'].to_numpy()[g]>=.1).sum())
F=np.where(F<0,np.nan,F/100.).astype('float32');G=np.where(G<0,np.nan,G/100.).astype('float32')
def geo(k,d):
    y,x=np.mgrid[:k,:k];dx=(x-(k-1)/2)*d;dy=-(y-(k-1)/2)*d;return np.hypot(dx,dy),np.degrees(np.arctan2(dx,dy))%360,dx,dy
rf,af,_,_=geo(76,4);rg,ag,DX,DY=geo(50,12)
cols={}
import warnings;warnings.filterwarnings('ignore')
for lo,hi in ((0,8),(8,20),(20,40),(40,70),(70,110),(110,150),(150,200),(200,300)):
    A,r,a=(F,rf,af) if hi<=150 else (G,rg,ag)
    for s in range(1 if lo==0 else 8):
        k=(r>=lo)&(r<hi)
        if lo:k&=(np.abs((a-45*s+180)%360-180)<=22.5)
        z=A[:,k]
        if np.isfinite(z).mean()<.3:continue
        cols[f'r{lo}_{s}']=np.log1p(np.nanmean(z,1));cols[f'w{lo}_{s}']=np.nanmean(z>=.1,1)
        if hi<=150:cols[f'x{lo}_{s}']=np.log1p(np.nanmax(z,1))
# déplacement entre deux heures (corrélation croisée) puis extrapolation
L=np.log1p(np.nan_to_num(G));mask=np.isfinite(G[0]).astype('float32')
shift=6 # 6 x 12 km = 72 km/h au plus
def motion(j):
    a,b=L[j-1],L[j]
    if a.sum()<1 or b.sum()<1:return 0,0,np.nan
    w=np.full((2*shift+1,)*2,-9.)
    for p in range(-shift,shift+1):
        for q in range(-shift,shift+1):
            A=a[max(0,-p):50-max(0,p),max(0,-q):50-max(0,q)];B=b[max(0,p):50-max(0,-p),max(0,q):50-max(0,-q)]
            M=mask[max(0,-p):50-max(0,p),max(0,-q):50-max(0,q)]*mask[max(0,p):50-max(0,-p),max(0,q):50-max(0,-q)]
            A=A*M;B=B*M;d=np.sqrt((A*A).sum()*(B*B).sum());w[p+shift,q+shift]=(A*B).sum()/d-.004*np.hypot(p,q) if d>0 else -9
    p,q=np.unravel_index(w.argmax(),w.shape);return p-shift,q-shift,w.max()
import multiprocessing as mp
with ProcessPoolExecutor(mp_context=mp.get_context("fork")) as pool:M=np.array([(0,0,np.nan)]+list(pool.map(motion,range(1,len(L)),chunksize=500)))
# lissage : moyenne des 3 dernières heures, pondérée par la corrélation
w=np.nan_to_num(M[:,2]).clip(0);num=lambda q:sum(np.roll(M[:,q]*w,k)*.6**k for k in range(3));den=sum(np.roll(w,k)*.6**k for k in range(3))
U,V=np.where(den>0,num(1)/np.maximum(den,1e-6),0),np.where(den>0,num(0)/np.maximum(den,1e-6),0)
cols|={'mu':U*12,'mv':-V*12,'mc':M[:,2]}
cy=cx=24.5
for k in range(1,7):
    for rad in (1.3,2.6):
        y=cy-V*k;x=cx-U*k;ix=np.round(x[:,None]+np.array([0,1,-1,0,0])*rad).astype(int);iy=np.round(y[:,None]+np.array([0,0,0,1,-1])*rad).astype(int);ok=(ix>=0)&(ix<50)&(iy>=0)&(iy<50)
        z=np.where(ok,G[np.arange(len(G))[:,None],iy.clip(0,49),ix.clip(0,49)],np.nan);cols[f'a{k}_{rad}']=np.log1p(np.nanmean(z,1))
rad=pd.DataFrame(cols).astype('float32');prev=rad[[q for q in rad if q[0] in 'r']].shift(1).add_suffix('p');rad=pd.concat([rad,prev],axis=1)
rad=rad.iloc[pos].set_axis(h.index);rad[~have]=np.nan;P('variables radar',rad.shape[1])
# --- variables actuelles : station, METAR, 17 stations
tables,msg=voisins.history('archive'),m.messages(m.read_files(archive='archive'));pl,ae=voisins.nearby(tables),voisins.complete(msg,m.moments(h.index+v.HOUR))
near=n.neighbours(h,tables,msg,pl,ae).astype('float32').set_axis(h.index);st=v.state(h)
tenm=v.ten_minutes(h.index);cal=pd.DataFrame({'hh':h.index.hour,'dd':h.index.dayofyear},index=h.index)
base=pd.concat([st,near,tenm.add_prefix('dix'),cal],axis=1);P('variables de base',base.shape[1])
SETS={'sans':base,'radar':pd.concat([base,rad],axis=1),'radar150':pd.concat([base,rad[[q for q in rad if not q.startswith(('r150','r200','w150','w200'))]]],axis=1)}
R=h['R'].to_numpy();idx=h.index;Q=[(pd.Timestamp(2026,a,1),pd.Timestamp(2026,a,1)+pd.DateOffset(months=3)) for a in (1,4,7)]+[(pd.Timestamp('2026-10-01'),pd.Timestamp('2026-11-01'))]
BIN={'objective':'binary','learning_rate':.04,'num_leaves':8,'min_data_in_leaf':200,'feature_fraction':.3,'bagging_fraction':.6,'bagging_freq':1,'lambda_l2':20,'verbosity':-1,'num_threads':4,'seed':0}
def fit(X,y,kind,offset=None):
    out=np.full(len(y),np.nan);imp=0
    for a,b in Q:
        last=idx.searchsorted(a)
        tr=np.arange(200,last-8);tr=tr[~np.isnan(y[tr])&have[tr]];te=np.flatnonzero((idx>=a)&(idx<b))
        p=dict(BIN) if kind=='bin' else {**BIN,'objective':'l2','num_leaves':15,'learning_rate':.05}
        b_=lgb.train(p,lgb.Dataset(X[tr],y[tr]),200 if kind=='bin' else 250);out[te]=b_.predict(X[te])
    return out,b_
week=((idx-pd.Timestamp('2026-01-01')).days//7)
def gain(e0,e1,ok):
    W=week[ok];u=np.unique(W);s0=np.array([e0[ok][W==q].sum() for q in u]);s1=np.array([e1[ok][W==q].sum() for q in u]);J=np.random.default_rng(0).integers(0,len(u),(2000,len(u)));g=100*(1-s1[J].sum(1)/s0[J].sum(1));return f'{100*(1-s1.sum()/s0.sum()):+.1f}% [{np.percentile(g,2.5):+.1f};{np.percentile(g,97.5):+.1f}]'
Xs={k:x.to_numpy('float32') for k,x in SETS.items()}
def shifted(a,k):return np.concatenate([a[k:],np.full(k,np.nan)])
for lim in (.1,1.):
    for k in range(1,7):
        y=shifted(np.where(np.isnan(R),np.nan,np.round(R,1)>=lim),k);E={}
        for s,X in Xs.items():
            p,b=fit(X,y,'bin');E[s]=(p-y)**2
        ok=~np.isnan(sum(E.values()))&have;cl=np.nanmean(y[ok]);cli=(cl-y)**2
        det=''
        P(f'pluie>={lim} +{k}h n={ok.sum()} fréq {100*cl:.1f}% | Brier sans {E["sans"][ok].mean():.4f} radar {E["radar"][ok].mean():.4f} climato {cli[ok].mean():.4f} | radar/sans {gain(E["sans"],E["radar"],ok)} | 300/150km {gain(E["radar150"],E["radar"],ok)}')
        if k in(1,3) and lim<1:
            b=pd.Series(b.feature_importance('gain'),SETS['radar150'].columns).sort_values(ascending=False);P('  plus utiles',list(b.index[:12]))
for key in ('R','T','H','G'):
    Y=h[key].to_numpy();f=h[key].ffill(limit=6).to_numpy()
    for k in (1,2,3,6):
        y=shifted(np.log1p(Y) if key=='R' else Y,k)-(0 if key=='R' else f);E={}
        for s in ('sans','radar'):
            p,_=fit(Xs[s],y,'reg');E[s]=(p-y)**2
        ok=~np.isnan(sum(E.values()))&have;P(f'{key} +{k}h RMSE {np.sqrt(E["sans"][ok].mean()):.3f} -> {np.sqrt(E["radar"][ok].mean()):.3f} (erreur²) {gain(E["sans"],E["radar"],ok)}')
