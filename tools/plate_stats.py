#!/usr/bin/env python3
"""plate_stats.py <png|jpg> x,y,w,h  -> mean RGB, luminance p2/p50/p98, saturation, G/R (sRGB).

The SAME numbers docs/realism/README.md section 1.1 quotes for the reference crops, so a
LOOK gate compares like with like instead of every checkpoint inventing its own statistic.
Inputs: a plate and a box as x,y,w,h (WIDTH and HEIGHT - PIL's crop takes left, top, right,
bottom, so the box is converted here; passing w,h straight to crop() yields a zero-height
black strip and a mean of 0, which is how one P3 review read as "the field went black").
Output: one line, the four numbers the gate names, on stdout.
Invariants: sRGB bytes, no colour-space conversion (the reference table is sRGB too); the box
is clamped by PIL, so an oversized box reports the clamped region rather than crashing.
How to change safely: change the formula here AND the README 1.1 table in the same commit -
the numbers are a contract with the planner's references, not a private probe.
"""
import sys

import numpy as np
from PIL import Image

if len(sys.argv) < 3:
    print(__doc__)
    sys.exit(1)

im = Image.open(sys.argv[1]).convert("RGB")
x, y, w, h = map(int, sys.argv[2].split(","))
a = np.asarray(im.crop((x, y, x + w, y + h))).astype(float)
m = a.reshape(-1, 3).mean(0)
lum = 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]
p = np.percentile(lum, [2, 50, 98])
sat = ((a.max(2) - a.min(2)) / np.maximum(a.max(2), 1)).mean()
print(f"mean {m.round(1).tolist()} lum p2/p50/p98 {p.round(1).tolist()} sat {sat:.2f} G/R {m[1] / m[0]:.2f}")
