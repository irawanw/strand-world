#!/usr/bin/env python3
"""lab_ellipse.py - measure the DAISY HEAD ELLIPSES in a plate (ref 09 check).

Purpose: docs/G10_FLOWERS.md ref 09 says an oxeye daisy head is a nearly flat
disc tilted 20-40 degrees in random directions, so from the side it reads as a
2:1 to 3:1 ellipse. The shader tilt (config/forbs.ts head.tiltMinRad/tiltMaxRad/
spreadRad) is a vertex rotation no tool here predicts, so measure it on pixels.

Method: the same masks as tools/lab_aim.py - petal = near-neutral bright pixels,
disc = gold (R-B large). For every petal component (>= --minpx px) whose
centroid has gold within 0.45 of its equivalent radius, report the axis-aligned
bounding box (w, h) and aspect w/h. A face-on head gives aspect ~1; a head
turned away gives 2-3. The plate is the source of truth, never the geometry.

Usage: python3 tools/lab_ellipse.py --plate bench/golden/<lab>/lab_side.png
Outputs: one JSON line per head, plus a summary line. Exit 0 always.
How to change safely: thresholds are calibrated on the ACES-tonemapped plate at
?flowerLab=1; re-check them if the head colours or the tone map change.
"""
import argparse
import json

import numpy as np
from PIL import Image
from scipy import ndimage


def masks(a):
    mx = a.max(2)
    mn = a.min(2)
    petal = (mn > 110) & ((mx - mn) < 45)
    disc = (a[:, :, 0] - a[:, :, 2] > 40) & (a[:, :, 0] > 60)
    return petal, disc


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--plate", required=True)
    ap.add_argument("--minpx", type=int, default=400)
    a = ap.parse_args()
    img = np.asarray(Image.open(a.plate).convert("RGB")).astype(int)
    petal, disc = masks(img)
    lab, n = ndimage.label(petal)
    heads = []
    for i in range(1, n + 1):
        ys, xs = np.nonzero(lab == i)
        area = len(xs)
        if area < a.minpx:
            continue
        cy, cx = ys.mean(), xs.mean()
        r = 0.45 * np.sqrt(area / np.pi)
        near = disc[max(0, int(cy - r)):int(cy + r) + 1, max(0, int(cx - r)):int(cx + r) + 1]
        if near.size == 0 or near.mean() < 0.02:
            continue  # no gold core: grass, not a head
        y0, y1 = ys.min(), ys.max()
        x0, x1 = xs.min(), xs.max()
        w, h = x1 - x0 + 1, y1 - y0 + 1
        heads.append({"centrePx": [round(cx, 1), round(cy, 1)], "w": int(w),
                      "h": int(h), "aspect": round(w / h, 2), "area": int(area)})
    for hd in sorted(heads, key=lambda d: -d["area"]):
        print(json.dumps(hd))
    ell = [d for d in heads if d["aspect"] >= 2.0]
    print(json.dumps({"heads": len(heads), "ellipses_2to1_or_more": len(ell),
                      "maxAspect": max((d["aspect"] for d in heads), default=0)}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
