#!/usr/bin/env python3
"""Round 9 blob meter: connected blobs with the planner's mask (R>=200,
R>=1.15G, R-B>=120), biggest 6, median / dark 10 % / light 10 %. Also solves the
biggest blob's world position from a known camera (three.js YXZ, fov 70 vertical)
so the hand-over cams can be placed on the head the plate ACTUALLY shows."""
import sys, json, math
import numpy as np
from PIL import Image

MASK = lambda R, G, B: (R >= 200) & (R >= 1.15 * G) & (R - B >= 120)


def blobs(path, keep=6, minpx=12):
    a = np.asarray(Image.open(path).convert('RGB')).astype(int)
    m = MASK(a[..., 0], a[..., 1], a[..., 2])
    ys, xs = np.nonzero(m)
    seen = set(zip(xs.tolist(), ys.tolist()))
    pts = list(seen)
    idx = {p: i for i, p in enumerate(pts)}
    lab = [-1] * len(pts)
    nb = 0
    for i, p in enumerate(pts):
        if lab[i] >= 0:
            continue
        stack, lab[i] = [p], nb
        while stack:
            x, y = stack.pop()
            for q in ((x+1,y),(x-1,y),(x,y+1),(x,y-1),(x+1,y+1),(x-1,y-1)):
                j = idx.get(q)
                if j is not None and lab[j] < 0:
                    lab[j] = nb
                    stack.append(q)
        nb += 1
    out = []
    for b in range(nb):
        sel = [pts[i] for i in range(len(pts)) if lab[i] == b]
        if len(sel) < minpx:
            continue
        px = a[np.array([p[1] for p in sel]), np.array([p[0] for p in sel])]
        lum = px @ [0.2126, 0.7152, 0.0722]
        dark = px[lum <= np.percentile(lum, 10)]
        lite = px[lum >= np.percentile(lum, 90)]
        xs_ = np.array([p[0] for p in sel]); ys_ = np.array([p[1] for p in sel])
        out.append(dict(n=len(sel), cx=float(xs_.mean()), cy=float(ys_.mean()),
                        w=int(xs_.max()-xs_.min()+1),
                        med=px.mean(axis=0).round().tolist(),
                        dark=dark.mean(axis=0).round().tolist(),
                        lite=lite.mean(axis=0).round().tolist()))
    out.sort(key=lambda d: -d['n'])
    return out[:keep], a.shape[1], a.shape[0]


def world_of(b, cam, head_diam=0.08):
    """Biggest blob -> world point. cam = (x,z,y,yaw,pitch)."""
    x, z, y, yaw, pitch = cam
    fx = 540.0 / math.tan(math.radians(70 / 2)) * (1080.0 / 1080.0)
    fx = 540.0 / math.tan(math.radians(35))
    xc = (b['cx'] - 960.0) / fx
    yc = -(b['cy'] - 540.0) / fx
    t = head_diam * fx / max(b['w'], 1)
    v = np.array([xc, yc, -1.0]) * t
    cy, sy, cp, sp = math.cos(yaw), math.sin(yaw), math.cos(pitch), math.sin(pitch)
    # YXZ: R = Ry(yaw) @ Rx(pitch)
    xr = cy * v[0] + sy * (cp * v[2] - sp * v[1])
    yr = sp * v[2] + cp * v[1]
    zr = -sy * v[0] + cy * (cp * v[2] - sp * v[1])
    return (x + xr, z + zr, y + yr, t)


if __name__ == '__main__':
    for p in sys.argv[1:]:
        bl, W, H = blobs(p)
        print(p.split('/')[-1], 'blobs', len(bl))
        for b in bl:
            print(f"   n={b['n']:5d} px ({b['cx']:.0f},{b['cy']:.0f}) w={b['w']:3d} "
                  f"med={tuple(b['med'])} dark10={tuple(b['dark'])} light10={tuple(b['lite'])}")
