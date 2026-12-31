#!/usr/bin/env python3
"""fix2_stats.py <box x,y,w,h> <plate> [plate...] -> the R2 FIX.2 gate numbers, one row each.

Purpose: FIX.2's gates (docs/realism/R2_FIX.md) are all read on ONE box - the README 1.1
  c1 near-sward box (0,400,1920,410) - and they are: luminance p2 >= 9, p50 in 60-75,
  G/R 1.2-1.4, and the contrast gate mean |laplacian| <= 1.4x the live plate's. This prints
  those plus the share of pixels under 4 (the brief's "no pixel cluster < 4") so a before /
  after pair is one command instead of four tools.
Numbers are the SAME formulas as tools/plate_stats.py (sRGB bytes, no colour conversion,
  luminance 0.2126R+0.7152G+0.0722B) - the |laplacian| is the 4-neighbour one on that
  luminance, mean of |4c - up - down - left - right|, which is what the checker's README 1.1
  contrast column uses.
Usage: python3 tools/fix2_stats.py 0,400,1920,410 bench/review/rl2fix2/*.png
Invariants: the box is clamped by PIL; the laplacian skips the 1-px border, so a box of
  width or height < 3 prints 0 rather than crashing.
How to change safely: any formula change goes here AND in plate_stats.py in the same commit.
"""
import sys

import numpy as np
from PIL import Image

if len(sys.argv) < 3:
    print(__doc__)
    sys.exit(1)

x, y, w, h = map(int, sys.argv[1].split(","))
for path in sys.argv[2:]:
    a = np.asarray(Image.open(path).convert("RGB").crop((x, y, x + w, y + h))).astype(float)
    lum = 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]
    p = np.percentile(lum, [2, 50, 98])
    m = a.reshape(-1, 3).mean(0)
    gr = m[1] / max(m[0], 1e-6)
    lap = np.abs(4 * lum[1:-1, 1:-1] - lum[:-2, 1:-1] - lum[2:, 1:-1]
                 - lum[1:-1, :-2] - lum[1:-1, 2:]).mean() if min(w, h) >= 3 else 0.0
    dark = (lum < 4).mean() * 100
    print(f"{path.split('/')[-1]:<26} p2 {p[0]:5.1f}  p50 {p[1]:5.1f}  p98 {p[2]:5.1f}  "
          f"G/R {gr:.2f}  |lap| {lap:6.2f}  px<4 {dark:5.2f}%  mean {m[0]:.0f},{m[1]:.0f},{m[2]:.0f}")
