#!/usr/bin/env python3
"""cloud2_ref.py - fair cloud sharpness reference (A1 FIX2).
Purpose: average 16 consecutive noise-free baseline plates (?cloudFreeze=1)
  and print mean |grad luma| of the average (REF), plus the ratio of a
  candidate plate against REF.
Inputs: <dir with f00.png..f15.png> [candidate.png] [x y w h].
Outputs: REF gradient and (if candidate given) candidate gradient + ratio %.
Invariants: linear mean of 8-bit sRGB plates, same crop for both; no resizing.
How to change safely: keep the luma weights and gradient operator of cloud2_sharp.py."""
import sys
import numpy as np
from PIL import Image

d = sys.argv[1]
files = [f'{d}/f{i:02d}.png' for i in range(16)]
acc = None
for f in files:
    a = np.asarray(Image.open(f).convert('RGB'), dtype=np.float32) / 16.0
    acc = a if acc is None else acc + a
crop = tuple(int(v) for v in sys.argv[3:7]) if len(sys.argv) >= 7 else None

def grad(im):
    if crop:
        x, y, w, h = crop
        im = im[y:y + h, x:x + w]
    lum = 0.2126 * im[:, :, 0] + 0.7152 * im[:, :, 1] + 0.0722 * im[:, :, 2]
    gx = np.abs(lum[1:-1, 2:] - lum[1:-1, :-2]) * 0.5
    gy = np.abs(lum[2:, 1:-1] - lum[:-2, 1:-1]) * 0.5
    return float((gx + gy).mean())

ref = grad(acc)
print(f'REF={ref:.4f}')
if len(sys.argv) >= 3:
    cand = np.asarray(Image.open(sys.argv[2]).convert('RGB'), dtype=np.float32)
    g = grad(cand)
    print(f'CAND={g:.4f} ratio={100.0 * g / ref:.1f}%')
