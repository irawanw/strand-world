#!/usr/bin/env python3
# rp3_dots.py - RP3: strict BRIGHT-DOT count per frame from an rp3_fly strip.
# The in-page hot metric (>55 luma over a 9x9 mean) also counts the green terrain
# texture that real=0 shares, so it cannot separate the user's "very bright random
# dots" from ordinary grass. This splits a frameRec sheet (12 cols x N rows, each
# cell the crop upscaled 3x nearest) back into frames and counts pixels brighter
# than their 9x9 (=>27x27 on the strip) neighbourhood by a HIGH threshold - a
# near-white point on green. The caption band at each cell's foot is masked out.
# Usage: rp3_dots.py STRIP.jpg [--cols 12] [--scale 3] [--th 110] [--crop 320,180]
import sys, json
import numpy as np
from PIL import Image

def arg(name, d):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else d

strip = sys.argv[1]
cols = int(arg('--cols', '12'))
scale = int(arg('--scale', '3'))
th = float(arg('--th', '110'))
cw, ch = [int(x) for x in arg('--crop', '320,180').split(',')]

im = np.asarray(Image.open(strip).convert('RGB')).astype(np.float32)
H, W, _ = im.shape
cellw, cellh = cw * scale, ch * scale
rows = H // cellh
n = rows * cols
lum = 0.2126 * im[..., 0] + 0.7152 * im[..., 1] + 0.0722 * im[..., 2]
# integral image over the WHOLE strip once; per-cell window sums stay inside a cell
ii = np.zeros((H + 1, W + 1), np.float32)
ii[1:, 1:] = np.cumsum(np.cumsum(lum, 0), 1)
r = 4 * scale  # 9x9 at scale
cap = 48       # caption band px at each cell foot (excluded from the count)
out = []
for k in range(n):
    cx = (k % cols) * cellw
    cy = (k // cols) * cellh
    x0, x1 = cx, cx + cellw
    y0, y1 = cy, cy + cellh - cap
    xs0 = np.maximum(x0 - r, cx); xs1 = np.minimum(x1 + r, cx + cellw)
    ys0 = np.maximum(y0 - r, cy); ys1 = np.minimum(y1 + r, cy + cellh)
    # per-pixel box sum with clipped borders (vectorised over the cell)
    yy = np.arange(y0, y1)[:, None]; xx = np.arange(x0, x1)[None, :]
    a = np.clip(xx - r, x0, cx + cellw); b = np.clip(xx + r + 1, x0, cx + cellw)
    c = np.clip(yy - r, y0, cy + cellh); d = np.clip(yy + r + 1, y0, cy + cellh)
    area = (b - a) * (d - c)
    s = ii[d, b] - ii[c, b] - ii[d, a] + ii[c, a]
    mean = s / area
    hot = int(((lum[y0:y1, x0:x1] - mean) > th).sum())
    out.append(hot)
out = np.array(out)
print(json.dumps({
    'strip': strip.split('/')[-1], 'th': th, 'frames': n,
    'dotMed': int(np.median(out)), 'dotMax': int(out.max()) if n else -1,
    'dotMean': round(float(out.mean()), 1) if n else -1,
    'perFrame': out.tolist()
}))
