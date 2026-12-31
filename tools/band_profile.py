#!/usr/bin/env python3
"""band_profile.py - luminance and G/R of a frame as a function of view DEPTH (planner 11-11).

Why: the walk seam where the blades end (user 09:40/09:50) is a change of brightness, hue and
texture with distance. Two boxes miss it; a profile shows it.
Usage: python3 tools/band_profile.py <depth.png> <frame.png> [<frame2.png> ...] [--x 700,1300] [--mask <png>]
  depth.png = the same cam shot with `?debug=1&dbg=67` (grey = viewZ / 50 m, terrain only).
  frame.png = the plate(s) to profile (live, real, arms), same cam and size.
  --mask = the plate the GROUND test is taken from. RL2.5c-3 found the bug this option fixes:
  the test used the FIRST frame, so every invocation with a different first frame selected a
  different pixel set and the same plate read two different luminances (c1 rows 520-760 read
  100 with one first frame, 50 with another). Pass the SAME mask plate for every run of a
  comparison; default is the first frame, which is only sound within one invocation.
Output: one line per 40 px row band: depth m, then per frame (lum, G/R, |lap| detail).
Gate (CP2.5c): adjacent depth bands within 0.90-1.10 in lum, |dG/R| <= 0.08, and the detail
measure must not fall by more than half from the last band with blades to the first without.
"""
import sys
import numpy as np
from PIL import Image

args = [a for a in sys.argv[1:] if not a.startswith('--')]
xr = (700, 1300)
mask_path = None
for i, a in enumerate(sys.argv):
    if a == '--x':
        xr = tuple(int(v) for v in sys.argv[i + 1].split(','))
        args = [x for x in args if x != sys.argv[i + 1]]
    if a == '--mask':
        mask_path = sys.argv[i + 1]
        # drop only the FIRST copy: the mask plate may also be one of the frames profiled
        if mask_path in args:
            args.remove(mask_path)
D = np.asarray(Image.open(args[0]).convert('RGB'), dtype=float)
F = [np.asarray(Image.open(p).convert('RGB'), dtype=float) for p in args[1:]]
M = np.asarray(Image.open(mask_path if mask_path else args[1]).convert('RGB'), dtype=float)
W = np.array([0.2126, 0.7152, 0.0722])
for y in range(0, D.shape[0] - 39, 40):
    sl = (slice(y, y + 40), slice(*xr))
    d = D[sl]
    grey = (abs(d[..., 0] - d[..., 1]) < 3) & (abs(d[..., 1] - d[..., 2]) < 3)
    # RL2.5c-2 found the sky false-matching the grey mask (h1's "25-40 m" band was sky): keep
    # only pixels the MASK plate paints as ground/vegetation (green above blue, not bright sky).
    f0 = M[sl]
    grey &= (f0[..., 1] > f0[..., 2] + 4) & (f0.sum(-1) < 600)
    dep = d[..., 0][grey].mean() / 255 * 50 if grey.sum() > 50 else float('nan')
    cells = []
    for f in F:
        b = f[sl]
        m = b[grey].mean(0) if grey.sum() > 50 else b.reshape(-1, 3).mean(0)
        L = b @ W
        lap = abs(4 * L[1:-1, 1:-1] - L[:-2, 1:-1] - L[2:, 1:-1] - L[1:-1, :-2] - L[1:-1, 2:]).mean()
        cells.append(f'{m @ W:6.1f} {m[1] / max(m[0], 1):4.2f} {lap:5.1f}')
    print(f'y{y:4d} {dep:5.1f} m | ' + ' | '.join(cells))
