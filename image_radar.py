import glob,numpy as np
k={f'20260510{x:02d}' for x in range(12,24)}
o={'heure':[],'fin':[],'c':[]}
for f in sorted(glob.glob('rr/**/rr-*.npz',recursive=True)):
    z=np.load(f);n=z['heure'].astype(str);i=np.flatnonzero([s in k for s in n])
    if len(i):
        for q in o:o[q].append((n if q=='heure' else z[q])[i])
o={q:np.concatenate(v) for q,v in o.items()}
print('>>',o['heure'],o['c'],o['fin'].shape);np.savez_compressed('extrait.npz',**o)
