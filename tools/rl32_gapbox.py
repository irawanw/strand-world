#!/usr/bin/env python3
"""rl32_gapbox.py - find the CP3.2 GAP BOX and price the kill arm on it.

Why a script and not an eye: the brief (planner 03:56) wants the m1 pair measured on a box
where `?dbg=1` shows `meadow_thatch` WINNING and the blades are SPARSE, and it wants the box
named. `?dbg=1` paints each ground pixel in its winning layer's colour (terrain/terrainDebug.glsl
`debugLayerColour`: layer 8 `meadow_thatch` = linear 0.55, 0.30, 0.10 = the only brown in the
table) and the blades are a different material, so they keep drawing over it: a BROWN pixel is
a gap where the thatch won, and a dense brown window is exactly the box.

Usage: rl32_gapbox.py <dbg1.png> <before.png> <after.png> [W] [H] [Y0] [Y1]
  W,H   = the window to slide (default 200x120)
  Y0,Y1 = the ROW BAND to search (default the whole frame). This matters: the densest brown
          window in the WHOLE frame is the far hillside, where the ground is the stored mean
          and no blade is sub-pixel - a "gap" there is not a gap. CP3.2 is about the gaps you
          walk through, so the band is the rows under the blade field.
Output: the box, the brown share inside it, then `plate_stats`-style numbers (mean RGB,
luminance p2/p50/p98, G/R) for the box in BOTH arms, plus the changed-pixel share between
them - which is the number that proves `?rk=GROUND` reaches the program at all.
Invariants: sRGB bytes, no colour-space conversion (same contract as tools/plate_stats.py);
the brown test is a hue test (R>G>B, B < 0.55R), not a fixed RGB, because the tone map moves
the exact code between cams.
How to change safely: this is a throwaway review probe for RL3.2 - if a later CP needs it,
fold it into tools/box_diff.mjs instead of growing a second box tool.
"""
import sys

import numpy as np
from PIL import Image

dbg_path, before_path, after_path = sys.argv[1:4]
WIN_W = int(sys.argv[4]) if len(sys.argv) > 4 else 200
WIN_H = int(sys.argv[5]) if len(sys.argv) > 5 else 120
Y0 = int(sys.argv[6]) if len(sys.argv) > 6 else 0
Y1 = int(sys.argv[7]) if len(sys.argv) > 7 else 10 ** 9

dbg = np.asarray(Image.open(dbg_path).convert("RGB"), dtype=np.float32)
h, w, _ = dbg.shape
r, g, b = dbg[..., 0], dbg[..., 1], dbg[..., 2]
brown = (r > g) & (g > b) & (b < 0.55 * r) & (r > 90) & (r < 235) & (g > 40)
print(f"brown (meadow_thatch) share of the dbg=1 frame: {100 * brown.mean():.2f} %")

# densest WIN_W x WIN_H window of the brown mask, via an integral image
ii = np.zeros((h + 1, w + 1), dtype=np.int64)
ii[1:, 1:] = np.cumsum(np.cumsum(brown.astype(np.int64), axis=1), axis=0)
y = np.arange(max(0, Y0), min(h - WIN_H, Y1 - WIN_H), 8)
x = np.arange(0, w - WIN_W, 8)
cnt = (ii[np.ix_(y + WIN_H, x + WIN_W)] - ii[np.ix_(y, x + WIN_W)]
       - ii[np.ix_(y + WIN_H, x)] + ii[np.ix_(y, x)])
jy, jx = np.unravel_index(np.argmax(cnt), cnt.shape)
bx, by, bn = int(x[jx]), int(y[jy]), int(cnt[jy, jx])
share = 100 * bn / (WIN_W * WIN_H)
print(f"GAP BOX {bx},{by},{WIN_W},{WIN_H}  brown inside: {share:.1f} %")


def stats(path, name):
    im = np.asarray(Image.open(path).convert("RGB"), dtype=np.float32)[by:by + WIN_H, bx:bx + WIN_W]
    lum = 0.2126 * im[..., 0] + 0.7152 * im[..., 1] + 0.0722 * im[..., 2]
    mr, mg, mb = im[..., 0].mean(), im[..., 1].mean(), im[..., 2].mean()
    p2, p50, p98 = np.percentile(lum, [2, 50, 98])
    print(f"  {name:14s} mean rgb {mr:6.1f},{mg:6.1f},{mb:6.1f}  G/R {mg / max(mr, 1e-3):.3f} "
          f"lum p2 {p2:5.1f} p50 {p50:5.1f} p98 {p98:5.1f}")
    return im


a = stats(before_path, "rk=GROUND")
c = stats(after_path, "real")
d = np.abs(a - c).max(axis=2)
print(f"  changed>8 in box: {100 * (d > 8).mean():.2f} %  max {d.max():.0f}  "
      f"mean abs {np.abs(a - c).mean():.3f}")
