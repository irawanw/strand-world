#!/usr/bin/env python3
"""oak_crown_shape.py - OAK3-5f2: measure crown DENSITY and shape the same way on our plates
and on the local reference photos. The old version built a hull from leaf pixels only and used
binary_fill_holes (which ignores bays open to the sky), so it reported 7-10 % holes for a tree
that is visibly a bare skeleton. This version:

  cover   = leaf pixels / crown hull pixels  (target 80-92 % -- a dense crown with some bays)
  holes   = enclosed sky inside the hull / hull  (a small number, not the cover complement)
  clumps  = connected dense leaf masses after a morphological opening
  rough   = leaf silhouette perimeter / convex-hull perimeter (1 = a clipped smooth hedge)

The crown hull is a MORPHOLOGICAL CLOSING of the leaf mask with a kernel ~8 % of the crown
width: it bridges the bays between limb masses into one envelope, so sparse flecks score a low
cover while a full crown scores high. The ground is excluded by horizon detection.
Usage: python3 tools/oak_crown_shape.py <image> [<image> ...]
Read-only; prints one line per image. How to change safely: tune the thresholds here, not in src.
"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial import ConvexHull


def metrics(path):
    a = np.asarray(Image.open(path).convert('RGB'), dtype=np.float32)
    h, w = a.shape[:2]
    r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]
    green = (g > r * 1.02) & (g > b * 1.15) & (g < 225) & (r < 205)
    # Flat meadow is uniform yellow-green; the crown is mottled. First uniform row = horizon.
    horizon = h
    for y in range(0, h, 4):
        band = green[y:y + 4]
        if band.mean() > 0.6 and band.std() < 18:
            horizon = y
            break
    leaf = green.copy()
    leaf[horizon:, :] = False
    ys, xs = np.nonzero(leaf)
    if len(ys) < 400:
        return None
    y0, y1 = np.percentile(ys, 0.5), np.percentile(ys, 99.5)
    x0, x1 = np.percentile(xs, 0.5), np.percentile(xs, 99.5)
    box = (slice(int(y0), int(y1) + 1), slice(int(x0), int(x1) + 1))
    m = leaf[box]
    bh, bw = m.shape
    # Crown hull: close the leaf mask with a wide kernel to bridge bays between masses.
    k = max(15, int(0.08 * min(bh, bw)))
    hull = ndimage.binary_closing(m, structure=np.ones((k, k)))
    hull = ndimage.binary_fill_holes(hull)
    if hull.sum() < 400:
        return None
    cover = 100.0 * m.sum() / hull.sum()
    filled_leaf = ndimage.binary_fill_holes(m)
    holes = 100.0 * (filled_leaf & ~m).sum() / hull.sum()
    # Roughness of the actual leaf silhouette (not the smoothed hull).
    outline = m ^ ndimage.binary_erosion(m)
    oy, ox = np.nonzero(outline)
    pts = np.column_stack([ox, oy])
    if len(pts) < 4:
        return None
    hp = ConvexHull(pts)
    hv = pts[hp.vertices]
    hull_per = np.linalg.norm(np.roll(hv, -1, axis=0) - hv, axis=1).sum()
    rough = outline.sum() / max(1, hull_per)
    # Clumps after an opening that erodes the thin bridges, keeping dense limb masses.
    ko = max(11, int(0.035 * min(bh, bw)))
    opened = ndimage.binary_opening(m, structure=np.ones((ko, ko)))
    cl, cn = ndimage.label(opened)
    sizes = sorted(ndimage.sum(opened.astype(np.int32), cl, range(1, cn + 1)), reverse=True)
    clumps = sum(1 for s in sizes if s > 0.05 * opened.sum())
    # H2: per-clump top/bottom luma. A lit clump is brighter on its sun-facing top.
    lum = 0.2126 * a[:, :, 0] + 0.7152 * a[:, :, 1] + 0.0722 * a[:, :, 2]
    lmask = lum[box]
    ratios = []
    # label ids of the significant components, recomputed from the size ranking
    counts = ndimage.sum(opened.astype(np.int32), cl, range(1, cn + 1))
    ids = [i + 1 for i in np.argsort(-counts) if counts[i] > 0.05 * opened.sum()]
    for lid in ids:
        yy, xx = np.nonzero(cl == lid)
        if len(yy) < 60:
            continue
        y0c, y1c = yy.min(), yy.max()
        third = max(1, (y1c - y0c + 1) // 3)
        topm = (cl == lid) & (np.indices(cl.shape)[0] < y0c + third)
        botm = (cl == lid) & (np.indices(cl.shape)[0] > y1c - third)
        if topm.sum() < 20 or botm.sum() < 20:
            continue
        t, bo = lmask[topm].mean(), lmask[botm].mean()
        if bo > 1:
            ratios.append(t / bo)
    luma_ratio = float(np.median(ratios)) if ratios else 0.0
    return cover, holes, clumps, rough, int(m.sum()), int(hull.sum()), int(horizon), k, luma_ratio


for p in sys.argv[1:]:
    v = metrics(p)
    if v is None:
        print(f'{p}: no crown detected')
    else:
        print(f'{p}: cover {v[0]:.1f}%  holes {v[1]:.1f}%  clumps {v[2]}  rough {v[3]:.2f}  top/bot luma {v[8]:.2f}  leafPx {v[4]}  hullPx {v[5]}')
