# Prévoir la pluie horaire de 1 à 6 h en déplaçant les cartes COMEPHORE (4 km)
import numpy as np
from scipy.ndimage import map_coordinates,gaussian_filter
from scipy.fft import rfft2,irfft2
K=6;RM=32 # 32 x 4 km/h = 128 km/h au plus
class Flux:
    def __init__(s,n,sig=15.,pas=20,pen=.003,glob=.5):
        s.n,s.pen,s.glob=n,pen,glob;s.N=n+RM+8;s.N+=s.N%2
        c=np.linspace(0,n-1,max(2,n//pas+1));s.cy,s.cx=[q.ravel() for q in np.meshgrid(c,c,indexing='ij')]
        y,x=np.mgrid[:n,:n].astype('float32');s.y,s.x=y,x
        d=np.stack([(y-a)**2+(x-b)**2 for a,b in zip(s.cy,s.cx)]);s.W=np.concatenate([np.exp(-d/2/sig**2),np.ones((1,n,n))]).astype('float32')
        s.fW=np.conj(rfft2(s.W,(s.N,s.N),workers=1));r=np.arange(-RM,RM+1);s.dy,s.dx=np.meshgrid(r,r,indexing='ij');s.r=r%s.N
        s.bad=np.hypot(s.dy,s.dx)>RM
        g=np.exp(-d/2/(pas*.9)**2);s.lis=g
    def pair(s,a,b):
        fa=np.conj(rfft2(s.W*a,(s.N,s.N)));fb=rfft2(b,(s.N,s.N));fb2=rfft2(b*b,(s.N,s.N))
        ix=np.ix_(range(len(s.W)),s.r,s.r);num=irfft2(fa*fb,(s.N,s.N))[ix];en=(s.W*a*a).sum((1,2));den=irfft2(s.fW*fb2,(s.N,s.N))[ix]
        return num/np.sqrt(np.maximum(den,0)*en[:,None,None]+.5),en
    def champ(s,maps):
        # maps : cartes récentes (log), de la plus ancienne à la plus récente
        C=0;E=0;w=1.
        for j in range(len(maps)-1,0,-1):
            c,e=s.pair(maps[j-1],maps[j]);C=C+w*c;E=E+w*e;w*=.6
        if E[-1]<1:return np.zeros((2,s.n,s.n),'float32')
        S=C[:-1]+s.glob*C[-1]-s.pen*np.hypot(s.dy,s.dx);S[:,s.bad]=-9
        k=S.reshape(len(S),-1).argmax(1);py,px=np.unravel_index(k,S.shape[1:]);o=[]
        for i,(p,q) in enumerate(zip(py,px)):
            f=[]
            for a,b,z in ((p,q,S[i,:,q]),(q,p,S[i,p,:])):
                t=0.
                if 0<a<2*RM and z[a-1]>-5 and z[a+1]>-5:
                    h=z[a-1]-2*z[a]+z[a+1];t=.5*(z[a-1]-z[a+1])/h if h<-1e-9 else 0.
                f.append(a-RM+np.clip(t,-.5,.5))
            o.append(f)
        o=np.array(o);w=E[:-1]*np.maximum(C[:-1].reshape(len(S),-1).max(1),0)+.02*E[:-1].max()+1e-6
        L=s.lis*w[:,None,None];return np.stack([(L*o[:,q,None,None]).sum(0)/L.sum(0) for q in (0,1)]).astype('float32')
    def avance(s,a,v,K=K):
        # a : mm avec NaN ; remontée des trajectoires, champ de déplacement fixe
        z=np.nan_to_num(a);m=np.isfinite(a).astype('float32');y,x=s.y.copy(),s.x.copy();out=[]
        for k in range(K):
            for _ in range(2):
                vy=map_coordinates(v[0],(y,x),order=1,mode='nearest');vx=map_coordinates(v[1],(y,x),order=1,mode='nearest');y=y-vy/2;x=x-vx/2
            M=map_coordinates(m,(y,x),order=1,cval=0.);Z=map_coordinates(z,(y,x),order=1,cval=0.);out.append(np.where(M>.99,Z,np.nan))
        return np.array(out,'float32')
