#!/usr/bin/env python3
"""lab_heads.py - measure EVERY flower head in a plate.

Purpose: the numbers the planner asks for on a flower plate.
  (1) does a head turned AWAY from the sun stay NEUTRAL? per head: mean sRGB,
      |R-B|, L*, and the projected ellipse ratio (round = facing the camera,
      2:1-3:1 = tipped, the ref-09 look);
  (2) does the EYE of a head under ~120 px across still read GOLD (ref 06 disc
      mean #B28311..#CFA422) instead of pale peach?
  (3) is the head ABOVE the sward, or eaten by blades? and for the yarrow
      corymb, does the mass have DARK gaps? both come out of the hole test
      below; the bright thin STREAKS are a separate tool, tools/lab_streaks.py.
Method: a head is a WARM bright blob - petals cream (R over G over B), eye gold
  (R far over G over B). Turf and grass are green (G over R) and the sky is blue
  (B over R), so `R > G + 4 and R > B + 20` isolates the flowers: checked on the
  g10side plate (grass reads [148,175,81] - excluded) and on ref 06.
  Connected components give the blobs; PCA of their pixel coordinates gives the
  projected ellipse (extent = 2*sqrt(3*variance), the 3-sd span that covers a
  filled ellipse). Inside a blob the gold sub-mask (R > 1.35 G > 1.3 B, the test
  lab_head.py uses) is the eye. The HOLE test fills the blob's silhouette and
  classifies what the holes are made of: green (G over R) is a grass blade
  crossing the head (buried), dark is the mass's own shadowed gap.
Inputs: --img <png> [--minArea 120] [--maxWidth 200] [--json out.json]
Output: one JSON line {nHeads, heads[]} plus a table on stderr; per head
  cx/cy, area, widthPx/minorPx (the projected ellipse), ratio, rgb, absRB, L,
  discPx/discRgb (the gold eye), occluded (hole share of the filled disc) and
  greenHole (share of those holes that are grass). Colours are sRGB 0-255 from
  the plate bytes (post tone-map); L* is CIE L* of the same value.
Invariants: blobs wider than --maxWidth are CLUMPS (two tilts averaged) and are
  dropped from heads[]; the mask uses only warm-bright pixels, so a green grass
  highlight or a blue sky patch can never be counted as a head.
How to change safely: retune the mask against a plate AND ref 06/09 together.
Run: python3 tools/lab_heads.py --img bench/golden/g10side/lab_side.png
"""
import argparse
import json
import math
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

ap = argparse.ArgumentParser()
ap.add_argument('--img', required=True)
ap.add_argument('--minArea', type=int, default=120)
ap.add_argument('--maxWidth', type=float, default=200)
ap.add_argument('--json', default='')
a = ap.parse_args()

rgb = np.asarray(Image.open(a.img).convert('RGB'), dtype=np.float64)
R, G, B = rgb[..., 0], rgb[..., 1], rgb[..., 2]
luma = 0.2126 * R + 0.7152 * G + 0.0722 * B
warm = (luma > 118) & (R > G + 4) & (R > B + 20)
gold = warm & (R > 1.35 * G) & (G > 1.3 * B)
lab, n = ndimage.label(warm)
heads = []
for sl in ndimage.find_objects(lab):
    if sl is None:
        continue
    h = sl[0].stop - sl[0].start
    w = sl[1].stop - sl[1].start
    if w > 1200 or h > 1200:  # the horizon / a cloud bank
        continue
    sub = lab[sl]
    idx = np.nonzero(sub)
    area = idx[0].size
    if area < a.minArea:
        continue
    # "heads at or above the sward top" as a PIXEL proof, and the corymb's
    # "dark gaps" as a number: fill the component's silhouette and look at what
    # the holes are made of. A GREEN hole (G over R) is a grass blade crossing
    # the head, i.e. the head is buried; a DARK hole is the mass's own shadowed
    # gap between bunches, which is what M2 is supposed to draw.
    ids = np.unique(sub[0])
    comp = sub == ids[ids > 0][0]
    filled = ndimage.binary_fill_holes(comp)
    hole = filled & ~comp
    hp = rgb[sl][hole]
    nHole = int(hole.sum())
    greenHole = float((hp[..., 1] > hp[..., 0] + 4).mean()) if nHole else 0.0
    holeShare = nHole / max(int(filled.sum()), 1)
    yy = idx[0].astype(np.float64)
    xx = idx[1].astype(np.float64)
    yc, xc = yy.mean(), xx.mean()
    cov = np.cov(np.vstack([xx - xc, yy - yc])) if area > 2 else np.zeros((2, 2))
    ev = np.sort(np.linalg.eigvalsh(cov))[::-1]
    major = 2 * math.sqrt(max(3 * ev[0], 1e-9))
    minor = 2 * math.sqrt(max(3 * ev[1], 1e-9))
    ratio = major / max(minor, 1e-6)
    px = rgb[sl][idx]
    mean = px.mean(axis=0)
    Y = (0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2]) / 255.0
    L = 116 * (Y ** (1 / 3)) - 16 if Y > 0.008856 else 903.3 * Y
    gsub = gold[sl][idx]
    nd = int(gsub.sum())
    rec = {
        'cx': round(float(xc + sl[1].start), 1), 'cy': round(float(yc + sl[0].start), 1),
        'occluded': round(holeShare, 3), 'greenHole': round(greenHole, 2),
        'area': area, 'widthPx': round(major, 1), 'minorPx': round(minor, 1),
        'ratio': round(ratio, 2),
        'rgb': [round(float(v), 1) for v in mean],
        'absRB': round(abs(float(mean[0] - mean[2])), 1), 'L': round(L, 1),
        'discPx': nd,
        'discRgb': [round(float(v), 1) for v in px[gsub].mean(axis=0)] if nd > 20 else None,
    }
    if w <= a.maxWidth and h <= a.maxWidth:
        heads.append(rec)

out = {'img': a.img, 'nHeads': len(heads),
       'heads': sorted(heads, key=lambda r: -r['widthPx'])}
if a.json:
    with open(a.json, 'w') as f:
        json.dump(out, f)
print(json.dumps({'img': out['img'], 'nHeads': out['nHeads'],
  'heads': out['heads'][:24]}))
for r in out['heads'][:12]:
    print(f"head  {r['cx']:6.0f},{r['cy']:6.0f} w={r['widthPx']:5.1f} "
          f"ratio={r['ratio']:4.2f} rgb={r['rgb']} |R-B|={r['absRB']:4.1f} "
          f"L={r['L']:4.1f} disc={r['discRgb']} holes={r['occluded']:.3f} "
          f"green={r['greenHole']:.2f}", file=sys.stderr)
print(f"nHeads={out['nHeads']}", file=sys.stderr)
