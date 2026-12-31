#!/usr/bin/env python3
"""lab_streaks.py - find and CLASSIFY the long thin bright runs in a plate.

Purpose: answer "what draws the dashed white diagonal streaks on the eye-level
  plate?" without guessing, and gate that they are GONE. A flat card whose plane
  passes through the eye collapses to a line; where the fragment pattern discards
  (the petal gaps, the leaf lobes) that line breaks into DASHES - a chain of tiny
  elongated bright blobs on one straight run. A head seen face-on is a round blob,
  a grass blade is a SOLID thin line, so both are separable from a dashed streak.
Method: threshold on luminance only (--luma) so nothing is pre-judged by colour,
  then per connected component:
    ratio = major/minor axis from the PCA of the pixel coordinates
    bboxFill = pixels / bounding-box area   (a thin diagonal run is mostly empty)
  A STREAK is ratio >= --ratio AND major >= --len AND bboxFill <= --maxFill:
  elongated, long, and ragged. Each is classified by the mean of its ORIGINAL
  bytes: FLOWER (R over G over B: petal cream / disc gold), GRASS (G over R),
  SKY (B over R), OTHER. With --close k the mask is closed by a k-px square
  first, which bridges the gaps of one dashed line so it counts ONCE instead of
  as N dashes (use it to measure the length of a run, not its dash count).
Inputs: --img <png> [--box x,y,w,h] [--luma 165] [--ratio 3] [--len 22]
        [--maxFill 0.32] [--close 0] [--json out.json]
Output: JSON on stdout {nStreaks, px, byKind:{KIND:{n,px}}, top:[...]} and a
  table on stderr.
Invariants: components with area < --minArea are noise and dropped; the class
  test uses the mean of the ORIGINAL bytes, not the mask, so a mixed blob reports
  its true average colour.
How to change safely: ratio/len/maxFill are what separate a streak from a head or
  a blade - re-check against a plate WITH streaks (bench/golden/g10side) and one
  WITHOUT (bench/golden/g10diagB2, forbs killed) whenever they move.
Run: python3 tools/lab_streaks.py --img bench/golden/g10side/lab_side.png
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
ap.add_argument('--box', default='')
ap.add_argument('--luma', type=float, default=165)
ap.add_argument('--ratio', type=float, default=3.0)
ap.add_argument('--len', type=float, default=22.0)
ap.add_argument('--maxFill', type=float, default=0.32)
ap.add_argument('--minArea', type=int, default=12)
ap.add_argument('--close', type=int, default=0)
ap.add_argument('--json', default='')
a = ap.parse_args()

img = np.asarray(Image.open(a.img).convert('RGB'), dtype=np.float64)
if a.box:
    x, y, w, h = [int(v) for v in a.box.split(',')]
    img = img[y:y + h, x:x + w]
R, G, B = img[..., 0], img[..., 1], img[..., 2]
luma = 0.2126 * R + 0.7152 * G + 0.0722 * B
mask = luma > a.luma
if a.close > 1:
    mask = ndimage.binary_closing(mask, structure=np.ones((a.close, a.close)))
lab, n = ndimage.label(mask)
out, kinds = [], {}
for sl in ndimage.find_objects(lab):
    if sl is None:
        continue
    sub = lab[sl]
    idx = np.nonzero(sub)
    area = idx[0].size
    if area < a.minArea:
        continue
    bh = sl[0].stop - sl[0].start
    bw = sl[1].stop - sl[1].start
    if bw > 1200 or bh > 1200 or area / (bw * bh) > a.maxFill:
        continue  # a solid blob: a head, a leaf, a blade, a cloud
    yy = idx[0].astype(np.float64)
    xx = idx[1].astype(np.float64)
    cov = np.cov(np.vstack([xx - xx.mean(), yy - yy.mean()]))
    ev = np.sort(np.linalg.eigvalsh(cov))[::-1]
    major = 2 * math.sqrt(max(3 * ev[0], 1e-9))
    minor = 2 * math.sqrt(max(3 * ev[1], 1e-9))
    ratio = major / max(minor, 1e-6)
    if ratio < a.ratio or major < a.len:
        continue
    mean = img[sl][idx].mean(axis=0)
    r, g, b = mean
    kind = 'FLOWER' if r > g + 4 and r > b + 20 else (
        'GRASS' if g > r + 4 else ('SKY' if b > r else 'OTHER'))
    rec = {'cx': round(float(xx.mean() + sl[1].start), 1),
           'cy': round(float(yy.mean() + sl[0].start), 1),
           'len': round(major, 1), 'ratio': round(ratio, 1),
           'fill': round(area / (bw * bh), 2), 'area': area,
           'angDeg': round(math.degrees(math.atan2(cov[0, 1], cov[0, 0])), 1),
           'rgb': [round(float(v), 1) for v in mean], 'kind': kind}
    out.append(rec)
    k = kinds.setdefault(kind, {'n': 0, 'px': 0})
    k['n'] += 1
    k['px'] += area
res = {'img': a.img, 'box': a.box, 'nStreaks': len(out),
       'px': int(sum(o['area'] for o in out)),
       'maxLen': max((o['len'] for o in out), default=0.0), 'byKind': kinds,
       'top': sorted(out, key=lambda o: -o['len'])[:14]}
if a.json:
    with open(a.json, 'w') as f:
        json.dump(res, f)
print(json.dumps({'nStreaks': res['nStreaks'], 'px': res['px'],
                  'maxLen': res['maxLen'], 'byKind': kinds}))
for o in res['top']:
    print(f"{o['kind']:6} {o['cx']:6.0f},{o['cy']:6.0f} len={o['len']:6.1f} "
          f"ratio={o['ratio']:5.1f} fill={o['fill']:4.2f} ang={o['angDeg']:6.1f} "
          f"rgb={o['rgb']}", file=sys.stderr)
print(f"nStreaks={res['nStreaks']} px={res['px']} maxLen={res['maxLen']} kinds="
      + ','.join(f"{k}:{v['n']}" for k, v in kinds.items()), file=sys.stderr)
