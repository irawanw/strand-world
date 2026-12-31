#!/usr/bin/env python3
"""lab_aim.py - aim a flower-lab crop from the RENDERED plate, not from geometry.

Purpose: the daisy head's screen position depends on the stem lean and curve the
shader applies (forb.frag.glsl), which no tool here predicts. So: shoot once at
a wide-ish labFov, find the head, and let this tool return the yaw/pitch that
centre it plus the fov that makes it `--target` px wide. Two shots, no modelling.

Head test (the yarrow umbel is a scatter of small white dots, so size plus a
yellow centre separates the two): the petal mask is near-white pixels; the disc
mask is gold (R,B far apart, G between). The head is the LARGEST connected petal
component (>= --minpx px) that has gold within 0.45 of its own radius.

Inputs: --plate <png> --cam "x,z,y,yaw,pitch,tHours" --fov <deg> [--target 420]
        [--minpx 400]
Output: one JSON line: centrePx, headPx (equivalent-area diameter), area, the
  corrected cam string, the next fov, and the ready --query string.
Math: focal px = (plate height / 2) / tan(fov/2); a target at +dx px right of the
  centre needs yaw -atan(dx/focal) because App.ts faces yaw 0 at -Z (north) and
  forward = (-sin yaw, -cos yaw), so east is negative yaw. Below centre (dy > 0)
  needs pitch -atan(dy/focal). Head width scales ~inversely with fov at a fixed
  stand (px ~ size * focal, focal ~ 1/tan(fov/2)), so a narrower fov enlarges:
  fov_next solves tan(fov/2) * headPx = tan(fov_next/2) * target.
Invariants: only the camera ROTATES (the stand stays), which is what makes the
  px->angle map exact. Run tools/lab_cams.mjs if the stand itself must move.
"""
import argparse
import json
import math

import numpy as np
from PIL import Image
from scipy import ndimage


def masks(a):
    f = a.astype(np.int32)
    mx = f.max(axis=2)
    mn = f.min(axis=2)
    petal = (mn > 140) & ((mx - mn) < 45)
    disc = (f[:, :, 0] > 110) & (f[:, :, 1] > 70) & (f[:, :, 2] < 0.65 * f[:, :, 1]) & (
        (f[:, :, 0] - f[:, :, 2]) > 60
    )
    return petal, disc


def find_head(petal, disc, minpx):
    lab, n = ndimage.label(petal)
    best = None
    for i in range(1, n + 1):
        ys, xs = np.nonzero(lab == i)
        area = len(ys)
        if area < minpx:
            continue
        cy, cx = ys.mean(), xs.mean()
        r = 0.45 * math.sqrt(area / math.pi)
        d2 = (np.nonzero(disc)[0][:, None] - cy) ** 2 + (np.nonzero(disc)[1][:, None] - cx) ** 2
        if (d2 < r * r).mean() < 0.03:
            continue
        if best is None or area > best[0]:
            best = (area, cx, cy)
    return best


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--plate", required=True)
    ap.add_argument("--cam", required=True)
    ap.add_argument("--fov", type=float, required=True)
    ap.add_argument("--target", type=float, default=420.0)
    ap.add_argument("--minpx", type=int, default=400)
    a = ap.parse_args()
    arr = np.asarray(Image.open(a.plate).convert("RGB"))
    h, w = arr.shape[:2]
    petal, disc = masks(arr)
    head = find_head(petal, disc, a.minpx)
    if head is None:
        print(json.dumps({"found": False, "why": "no white blob with a gold centre"}))
        return 1
    area, cx, cy = head
    head_px = 2 * math.sqrt(area / math.pi)
    focal = (h / 2) / math.tan(math.radians(a.fov) / 2)
    x, z, y, yaw, pitch, tod = [float(v) for v in a.cam.split(",")]
    yaw -= math.atan((cx - w / 2) / focal)
    pitch -= math.atan((cy - h / 2) / focal)
    half = math.tan(math.radians(a.fov) / 2) * head_px / a.target
    fov_next = min(70.0, max(4.0, math.degrees(2 * math.atan(half))))
    cam = f"{x:.3f},{z:.3f},{y:.3f},{yaw:.4f},{pitch:.4f},{tod:.2f}"
    print(
        json.dumps(
            {
                "found": True,
                "centrePx": [round(cx, 1), round(cy, 1)],
                "headPx": round(head_px, 1),
                "area": area,
                "focalPx": round(focal, 1),
                "cam": cam,
                "fov": round(fov_next, 2),
                "query": f"&flowerLab=1&res=1&labFov={fov_next:.1f}",
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
