#!/usr/bin/env python3
"""cloud2_sharp.py - cloud-edge sharpness metric (A1 revised gate).
Purpose: mean |gradient| of luma in a cloud crop, used to require >= 90 % of
  baseline sharpness at u2_sky and c1_up.
Inputs: <plate.png> [x y w h]. Outputs: one float (mean abs central-difference
  gradient of 0.2126R+0.7152G+0.0722B luma, 8-bit units per pixel).
Invariants: same crop box for old and new; no resizing or smoothing.
How to change safely: keep the luma weights and central-difference operator."""
import sys
import numpy as np
from PIL import Image

p = sys.argv[1]
im = np.asarray(Image.open(p).convert('RGB'), dtype=np.float32)
if len(sys.argv) >= 6:
    x, y, w, h = (int(v) for v in sys.argv[2:6])
    im = im[y:y + h, x:x + w]
lum = 0.2126 * im[:, :, 0] + 0.7152 * im[:, :, 1] + 0.0722 * im[:, :, 2]
gx = np.abs(lum[1:-1, 2:] - lum[1:-1, :-2]) * 0.5
gy = np.abs(lum[2:, 1:-1] - lum[:-2, 1:-1]) * 0.5
print(f'{float((gx + gy).mean()):.4f}')
