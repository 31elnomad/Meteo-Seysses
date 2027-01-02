# Réglage sur 2025, scores sur janv.-oct. 2026
import glob,json,sys,numpy as np,pandas as pd,multiprocessing as mp
from deplacer import *
P=lambda *a:print('>>',*a,flush=True)
Z=[np.load(f) for f in sorted(glob.glob('rr/**/r4-*.npz',recursive=True)) if f[-10:-4]>='202501'];nm=np.concatenate([z['heure'] for z in Z]).astype(str);g=np.concatenate([z['g'] for z in Z]);del Z
t=pd.to_datetime([s[:8] for s in nm],utc=True)+pd.to_timedelta([int(s[8:]) for s in nm],unit='h');o=np.argsort(t);t=t[o];g=g[o]
T=pd.date_range(t[0],t[-1],freq='h');pos=pd.Index(t).get_indexer(T);n=g.shape[1];P('heures',len(T),'manquantes',(pos<0).sum(),'grille',n)
def carte(i):
    if i<0 or i>=len(T) or pos[i]<0:return None
    a=g[pos[i]].astype('float32');return np.where(a<0,np.nan,a/100)
yy,xx=np.mgrid[:n,:n];R=np.hypot(yy-(n-1)/2,xx-(n-1)/2)*4;zone=R<=250
TH=(.1,1.,5.);SG=(0,1,2,3,5,8,12,18);nb=40
CONF={'base':{},'large':dict(sig=22.,pas=25),'fin':dict(sig=10.,pas=15),'global':dict(glob=5.)}
FL={}
def prep(i,hist,conf='base'):
    L=[carte(j) for j in range(i-hist,i+1)];fut=[carte(i+k) for k in range(1,K+1)]
    if any(q is None for q in L+fut):return None
    if conf not in FL:FL[conf]=Flux(n,**CONF[conf])
    f=FL[conf];v=f.champ([np.log1p(np.nan_to_num(q)/.3).astype('float32') for q in L]);return L[-1],np.array(fut),f.avance(L[-1],v),v
def cont(p,o,ok):
    r=[]
    for h in TH:a=(p>=h)&ok;b=(o>=h)&ok;r.append([(a&b).sum(),a.sum(),b.sum()])
    return r
def regle(a):
    i,conf,hist=a;q=prep(i,hist,conf)
    if q is None:return None
    _,F,A,_=q;return [cont(A[k],F[k],zone&np.isfinite(A[k])&np.isfinite(F[k])) for k in range(K)]
def lisse(a,ok,h,s):
    b=((a>=h)&ok).astype('float32')
    return b if s==0 else gaussian_filter(b,s,truncate=3)/np.maximum(gaussian_filter(ok.astype('float32'),s,truncate=3),1e-3)
def sigma(i):
    q=prep(i,HIST,BEST)
    if q is None:return None
    c,F,A,_=q;out=np.zeros((2,K,len(TH),len(SG),3,nb+1))
    for m in range(2):
        for k in range(K):
            p=A[k] if m==0 else c;okp=np.isfinite(p);ok=zone&np.isfinite(A[k])&np.isfinite(F[k])&okp
            for a,h in enumerate(TH):
                y=F[k][ok]>=h
                for b,s in enumerate(SG):
                    z=lisse(p,okp,h,s)[ok];j=np.round(np.sqrt(z.clip(0,1))*nb).astype(int);out[m,k,a,b,0]+=np.bincount(j,minlength=nb+1);out[m,k,a,b,1]+=np.bincount(j,y,minlength=nb+1)
    return out
def score(i):
    q=prep(i,HIST,BEST)
    if q is None:return None
    c,F,A,v=q;r=np.zeros((2,K,len(TH),3));b=np.zeros((3,K,len(TH)));N=np.zeros(K);fia=np.zeros(K);ab=np.zeros((2,K));st=np.full((2,K,len(TH)),np.nan);so=np.full(K,np.nan);ce=n//2
    for k in range(K):
        okA=np.isfinite(A[k]);okc=np.isfinite(c);mes=zone&okc;ok=mes&okA&np.isfinite(F[k]);N[k]=ok.sum();fia[k]=(mes&okA).sum()/mes.sum();so[k]=F[k][ce,ce]
        for m,p in enumerate((A[k],c)):
            okp=okA if m==0 else okc;r[m,k]=cont(p,F[k],ok);ab[m,k]=np.abs(p-F[k])[ok].sum()
            for a,h in enumerate(TH):
                j=np.round(np.sqrt(lisse(p,okp,h,SG[SB[m,k,a]]).clip(0,1))*nb).astype(int);z=CAL[m,k,a][j];b[m,k,a]=((z-(F[k]>=h))**2)[ok].sum()
                if okA[ce,ce]:st[m,k,a]=z[ce,ce]
        for a,h in enumerate(TH):b[2,k,a]=((CLI[a]-(F[k]>=h))**2)[ok].sum()
    return i,r,b,N,fia,ab,st,so,np.nanmean(np.where(zone,c,np.nan)),np.mean(np.where(zone&np.isfinite(c),c>=.1,0)),np.nanmax(np.where(zone,c,np.nan)),[np.nanmean(np.where(zone,F[k],np.nan)) for k in range(K)]
ctx=mp.get_context('fork')
def run(f,J):
    with ctx.Pool(4) as p:return [q for q in p.imap(f,J,chunksize=16) if q is not None]
i0,i1=T.get_loc(pd.Timestamp('2025-01-01',tz='UTC')),T.get_loc(pd.Timestamp('2026-01-01',tz='UTC'))
pluie=np.array([0 if p<0 else ((g[p]>=10)&zone).sum() for p in pos])
# 1. réglage du déplacement : heures pluvieuses de 2025
J=[i for i in range(i0,i1-7,7) if pluie[i]>200];P('réglage sur',len(J),'heures')
csi=lambda c:c[...,0]/(c[...,1]+c[...,2]-c[...,0]);S={}
for conf in CONF:
    for h in (1,2):
        c=csi(np.sum(run(regle,[(i,conf,h) for i in J]),0));S[conf,h]=c[:3,:2].mean();P(conf,h,'CSI 0,1 mm',c[:,0].round(3),'1 mm',c[:,1].round(3))
BEST,HIST=max(S,key=S.get);P('retenu',BEST,HIST)
# 2. lissage et calage des risques sur 2025
Q=np.sum(run(sigma,range(i0+1,i1-7,5)),0);SB=np.zeros((2,K,len(TH)),int);CAL=np.zeros((2,K,len(TH),nb+1));CLI=[Q[0,0,a,0,1].sum()/Q[0,0,a,0,0].sum() for a in range(len(TH))]
def iso(N,Y):
    B=[]
    for i,(a,y) in enumerate(zip(N,Y)):
        if a==0:continue
        B.append([y,a,[i]])
        while len(B)>1 and B[-2][0]/B[-2][1]>=B[-1][0]/B[-1][1]:y2,a2,l=B.pop();B[-1]=[B[-1][0]+y2,B[-1][1]+a2,B[-1][2]+l]
    x=[i for q in B for i in q[2]];return np.interp(range(len(N)),x,[q[0]/q[1] for q in B for _ in q[2]])
for m in range(2):
    for k in range(K):
        for a in range(len(TH)):
            e=[]
            for b in range(len(SG)):
                A_,Y=Q[m,k,a,b,0],Q[m,k,a,b,1];z=iso(A_,Y);e.append((A_*z*z-2*z*Y+Y).sum()/A_.sum())
            SB[m,k,a]=np.argmin(e);CAL[m,k,a]=iso(Q[m,k,a,SB[m,k,a],0],Q[m,k,a,SB[m,k,a],1])
P('flou retenu (km), déplacement',(np.array(SG)[SB[0]]*4).tolist(),'climat',np.round(CLI,4))
# 3. scores 2026
j1=len(T)-7;X=run(score,range(i1,j1));I=np.array([x[0] for x in X]);r,b,N,fia,ab,st,so=[np.array([x[q] for x in X]) for q in range(1,8)];moy,cou,mx=[np.array([x[q] for x in X]) for q in (8,9,10)];fm=np.array([x[11] for x in X])
P('heures notées',len(I));W=((T[I]-T[i1]).days//7).to_numpy();u=np.unique(W);B=np.array([b[W==w].sum(0) for w in u]);rw=np.array([r[W==w].sum(0) for w in u]);rng=np.random.default_rng(0).integers(0,len(u),(1000,len(u)))
ci=lambda f:np.percentile(f,[2.5,97.5],axis=0)
res={'csi':csi(r.sum(0)).tolist(),'biais':(r.sum(0)[...,1]/r.sum(0)[...,2]).tolist(),'gain_csi':ci(np.array([csi(rw[q].sum(0))[0]-csi(rw[q].sum(0))[1] for q in rng])).tolist(),
'bss':(1-b.sum(0)[:2]/b.sum(0)[2]).tolist(),'bss_ci':ci(np.array([1-B[q].sum(0)[:2]/B[q].sum(0)[2] for q in rng])).tolist(),'bss_diff':ci(np.array([1-B[q].sum(0)[0]/B[q].sum(0)[1] for q in rng])).tolist(),
'mae':(ab.sum(0)/N.sum(0)).tolist(),'fiable_moy':fia[cou>.05].mean(0).tolist(),'fiable_q':np.percentile(fia[cou>.05],[10,50],axis=0).tolist(),'n':len(I),'best':[BEST,HIST],'flou_km':(np.array(SG)[SB]*4).tolist(),'climat':CLI,
'seysses_couvert':np.isfinite(st[:,0,:,0]).mean(0).tolist(),'n_pluie':int((cou>.05).sum())}
se={}
for k in range(K):
    for a,h in enumerate(TH[:2]):
        ok=np.isfinite(st[:,0,k,a])&np.isfinite(so[:,k]);y=so[ok,k]>=h;f=y.mean();se[f'{h}_{k+1}']=[float(1-((st[ok,m,k,a]-y)**2).mean()/((f-y)**2).mean()) for m in (0,1)]+[int(y.sum())]
res['seysses']=se;json.dump(res,open('sortie/scores.json','w'));P(json.dumps(res))
# 4. cas à montrer : un épisode de pluie générale, des averses/orages, le 10 mai
d=fm.mean(1);mn=T[I].month.to_numpy();h=dict(zip(I,range(len(I))))
cas={'orage du 10 mai':T.get_loc(pd.Timestamp('2026-05-10 17:00',tz='UTC'))}
q=np.where(np.isin(mn,(1,2,3,10)),d,0);cas['pluie générale']=int(I[q.argmax()])
q=np.where(np.isin(mn,(6,7,8))&(cou<.15)&(cou>.04),mx,0);cas['orages isolés']=int(I[q.argmax()])
out={}
for z,(c,i) in enumerate(cas.items()):
    a,F,A,v=prep(i,HIST,BEST);pr=np.array([CAL[0,k,0][np.round(np.sqrt(lisse(A[k],np.isfinite(A[k]),.1,SG[SB[0,k,0]]).clip(0,1))*nb).astype(int)] for k in range(K)]);e=lambda x:np.where(np.isnan(x),-1,np.round(x*100)).astype('int16')
    out|={f'nom{z}':c,f't{z}':str(T[i]),f'a{z}':e(a),f'F{z}':e(F),f'A{z}':e(A),f'p{z}':e(np.where(np.isfinite(A),pr,np.nan)),f'v{z}':v[:,::10,::10]}
    P(c,T[i],'vent km/h',(v[1].mean()*4).round(),(-v[0].mean()*4).round())
np.savez_compressed('sortie/cas.npz',**out)
