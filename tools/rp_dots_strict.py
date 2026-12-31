# rp_dots_strict.py - RP4 (planner 08:45): the planner's strict per-frame white/red dot counter,
# copied verbatim from their scratchpad dots.py per the RP4 brief. Counts isolated
# bright (white/red) dots per 960x540 strip cell after a median filter; run on the
# before|after rp4_fly strips to show the count stays ~0 with the clump cards deleted.

import sys, glob, numpy as np
from PIL import Image
from scipy.ndimage import median_filter
def count(path):
    im = np.asarray(Image.open(path).convert('RGB')).astype(np.float32)
    H, W, _ = im.shape
    fw, fh = 960, 540
    out = []
    for r in range(H // fh):
        for c in range(W // fw):
            f = im[r*fh:(r+1)*fh-40, c*fw:(c+1)*fw]  # skip caption band
            L = f.mean(2)
            med = median_filter(L, size=5)
            sat = f.max(2) - f.min(2)
            # isolated bright point: well above local median and bright in absolute terms
            R,G,B = f[...,0],f[...,1],f[...,2]
            m = (L - med > 40) & (L > 100) & ((sat < 45) | (R > G))
            out.append(int(m.sum()))
    return out
for p in sys.argv[1:]:
    o = count(p)
    print(f"{p.split('/')[-2]:14s} dots/frame median {int(np.median(o)):5d}  max {max(o):5d}")
