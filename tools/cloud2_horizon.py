#!/usr/bin/env python3
"""cloud2_horizon.py - A5 horizon join metric (far terrain vs sky just above).
Purpose: measure the mean RGB of a 20x10 px patch of far terrain at the horizon
against a 20x10 px sky patch just above it, for a baseline and a candidate build.
Inputs: two filename templates with a {cam} placeholder (baseline first).
Outputs: per-cam mean RGB, per-channel and Euclidean difference, and the delta
between the two builds. Patch boxes are fixed across builds on the same cam.
Invariants: no resizing; 1360x765 3060 plates; 20x10 px boxes in top-left coords.
How to change safely: keep patch boxes identical for old and new; pick boxes on
the far hazy ridge and cloud-free sky directly above it."""
import sys
import numpy as np
from PIL import Image

# cam: (terrain x, y, sky x, y), box size 20x10 px for both patches.
BOXES = {
    'u1_ground': (510, 548, 510, 525),
    'c2_fly': (1170, 472, 1170, 450),
    'horizon': (770, 352, 770, 330),
}


def means(path, tx, ty, sx, sy):
    a = np.asarray(Image.open(path).convert('RGB'), dtype=float)
    t = a[ty:ty + 10, tx:tx + 20].mean(axis=(0, 1))
    s = a[sy:sy + 10, sx:sx + 20].mean(axis=(0, 1))
    return t, s


def report(label, tmpl):
    out = {}
    for cam, (tx, ty, sx, sy) in BOXES.items():
        t, s = means(tmpl.format(cam=cam), tx, ty, sx, sy)
        d = np.abs(t - s)
        out[cam] = (t, s, d, float(np.linalg.norm(d)))
        print(f'{label:6s} {cam:10s} terrain={np.round(t, 1)} sky={np.round(s, 1)} '
              f'absDiff={np.round(d, 1)} L2={out[cam][3]:.1f}')
    return out


base = report('BASE', sys.argv[1])
cand = report('CAND', sys.argv[2])
for cam in BOXES:
    print(f'DELTA  {cam:10s} L2 {base[cam][3]:.1f} -> {cand[cam][3]:.1f} '
          f'({cand[cam][3] - base[cam][3]:+.1f})')
