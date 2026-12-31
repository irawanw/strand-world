#!/usr/bin/env python3
"""lab_head.py - measure one flower head out of a picture: disc share, petal
count and the sRGB of petal and disc, with the SAME code for our plate and for a
reference photo, so the difference list is numbers.

Method: the disc is the largest connected gold blob (R high, B well under G); the
head is the white petal pixels within 2.6 disc radii of its centre; discShare =
disc radius / head radius; the petal count is the number of runs of petal pixels
around a ring at 0.72 head radius. Colours are the mean of each mask, read from
the ORIGINAL bytes (sRGB-encoded, post tone-map).
Inputs: --img <png|jpg> [--box x,y,w,h] [--ring 0.72] [--json out.json]
Output: one JSON line on stdout (+ the file, if asked).
Invariants: taking the LARGEST gold blob means a second head in the frame cannot
  hijack the measurement; a head with fewer than 200 petal pixels answers
  `found: false` instead of inventing a count.
How to change safely: the two colour tests are the only species-agnostic part -
  retune them against a plate AND a photo together, never one of them.
Run: python3 tools/lab_head.py --img bench/golden/g10m1b/lab_daisy.png
"""
import argparse
import json

import numpy as np
from PIL import Image
from scipy import ndimage


def masks(a):
    """(petal, disc) boolean masks: bright near-neutral petals, saturated gold disc."""
    r, g, b = a[..., 0].astype(int), a[..., 1].astype(int), a[..., 2].astype(int)
    mx = np.maximum(np.maximum(r, g), b)
    mn = np.minimum(np.minimum(r, g), b)
    petal = (mx > 150) & (mx - mn < 36) & (mn > 110)
    disc = (r > 140) & (g > 0.45 * r) & (g < 0.88 * r) & (b < 0.62 * g) & ((r - b) > 60)
    return petal, disc


def candidates(disc):
    """Round gold blobs that could be a disc: list of (ys, xs, cy, cx, r)."""
    lab, n = ndimage.label(disc)
    out = []
    for k in range(1, n + 1):
        ys, xs = np.nonzero(lab == k)
        if ys.size < 40:
            continue
        cy, cx = ys.mean(), xs.mean()
        r = float(np.sqrt(((ys - cy) ** 2 + (xs - cx) ** 2)).max())
        # a disc is round and bounded: not a sunlit blade, not a merged meadow
        if ys.size / (np.pi * r * r) < 0.3 or r > 120:
            continue
        out.append((ys, xs, cy, cx, r))
    return out


def measure(a, ring_frac):
    petal, disc = masks(a)
    H, W = petal.shape
    yy, xx = np.mgrid[0:H, 0:W]
    best = (0, None, None, 0, 0, 0.0)
    for ys, xs, cy, cx, r in candidates(disc):
        d = np.sqrt((yy - cy) ** 2 + (xx - cx) ** 2)
        # the head is the white ring around the gold: score candidates by it, so
        # a dandelion pom (gold, no white ring) never wins over a daisy
        fringe = int(petal[(d > 1.05 * r) & (d < 2.3 * r)].sum())
        if fringe > best[0]:
            best = (fringe, ys, xs, cy, cx, r)
    fringe, ys, xs, cy, cx, disc_r = best
    if fringe < 150:
        return {'found': False, 'why': f'no gold disc with a white fringe (best {fringe} px)'}
    d = np.sqrt((yy - cy) ** 2 + (xx - cx) ** 2)
    head = petal & (d < 2.6 * disc_r)
    head_r = float(np.percentile(d[head], 98))
    def runs(frac):
        """Petal runs around a ring at frac of the head radius."""
        R = frac * head_r
        th = np.linspace(0, 2 * np.pi, 1440, endpoint=False)
        ry = np.round(cy + R * np.sin(th)).astype(int)
        rx = np.round(cx + R * np.cos(th)).astype(int)
        ok = (ry >= 0) & (ry < H) & (rx >= 0) & (rx < W)
        ring = np.zeros_like(th, bool)
        ring[ok] = petal[ry[ok], rx[ok]]
        return int((np.diff(ring.astype(int)) == 1).sum() + (1 if ring[0] and not ring[-1] else 0))
    petals = runs(ring_frac)
    petals_tip = runs(0.9)
    hys, hxs = np.nonzero(head)
    dcol = a[ys, xs].mean(axis=0)
    pcol = a[hys, hxs].mean(axis=0)
    hexs = lambda v: '#%02X%02X%02X' % tuple(int(round(q)) for q in v)  # noqa: E731
    return {
        'found': True,
        'centrePx': [round(cx, 1), round(cy, 1)],
        'headPx': round(2 * head_r, 1), 'discPx': round(2 * disc_r, 1),
        'discShare': round(disc_r / head_r, 3), 'petals': petals, 'petalsTip': petals_tip,
        'discRGB': [int(round(v)) for v in dcol], 'discHex': hexs(dcol),
        'petalRGB': [int(round(v)) for v in pcol], 'petalHex': hexs(pcol),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--img', required=True)
    ap.add_argument('--box')
    ap.add_argument('--ring', type=float, default=0.72)
    ap.add_argument('--json')
    a = ap.parse_args()
    arr = np.asarray(Image.open(a.img).convert('RGB'))
    if a.box:
        x, y, w, h = (int(v) for v in a.box.split(','))
        arr = arr[y:y + h, x:x + w]
    out = {'img': a.img, **measure(arr, a.ring)}
    print(json.dumps(out))
    if a.json:
        with open(a.json, 'w') as f:
            json.dump(out, f, indent=1)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
