# g7_band.py - near-band colour probe for the G7e verdict (throwaway, planner
# verdict 11-04: the refs' near band is green leaf mass G/R ~1.24, ours reads
# ~1.00 = straw + soil). Prints per-cam stats for the bottom 55% strip (the
# <8 m band) of a golden PNG: mean sRGB, G/R and B/R ratios, and the % of
# pixels that are "grass" (G strictly over R), with the gTone v1->v2 blade-pull
# ratio v2/v1 = (0.80/0.88, 0.99/0.93, 0.78/0.86) applied on top - so a
# tone-v1 capture (g7e4) reads as if it were v2 before re-shooting.
# Usage: python3 tools/g7_band.py bench/golden/<label>/<cam>.png [more...]
import sys
from PIL import Image
import numpy as np

for p in sys.argv[1:]:
    im = Image.open(p).convert("RGB")
    w, h = im.size
    a = np.asarray(im.crop((0, int(h * 0.45), w, h)), dtype=np.float64)
    px = a.reshape(-1, 3)
    r, g, b = px[:, 0], px[:, 1], px[:, 2]
    grass = g > r
    v2 = px * np.array([0.80 / 0.88, 0.99 / 0.93, 0.78 / 0.86])
    v2g = v2[:, 1] > v2[:, 0]
    print(
        f"{p.split('/')[-1]:16s} px={len(px):7d} mean={a.mean(axis=(0,1)).round(2)} "
        f"G/R={g.mean()/r.mean():.3f} B/R={b.mean()/r.mean():.3f} "
        f"grass={100*grass.mean():.1f}% v1->v2 mean={(v2.reshape(a.shape)).mean(axis=(0,1)).round(2)} "
        f"G/R={(v2[:,1].mean()/v2[:,0].mean()):.3f} grass={100*v2g.mean():.1f}%"
    )
