#!/usr/bin/env python3
"""te1_leaf_luma.py - TE1 leaf-glow metric (planner 12:08: "mean leaf-pixel luma of
one ez tree vs the ?ezv1=1 tree at the SAME cam/time; target ez within +-10 % of v1
and not whiter than the grass in sun").

Two PNGs of the SAME cam, seed and hour that differ ONLY in the tree path are the
honest pair: the trees are literally the only pixels that differ, so "leaf pixel"
needs no segmentation - it is the pixel set whose value moved. The grass reference
is the median luma of the bottom band of the frame (the meadow), measured in BOTH
arms (it barely moves, which is the sanity check).

Usage: tools/te1_leaf_luma.py <v1.png> <ez.png> [--diff 12]
Output: one row per metric, plus the changed-pixel count, as text.
"""
import sys

import numpy as np
from PIL import Image


def saturation(path: str) -> np.ndarray:
    """Per-pixel saturation (max-min over max) in 0..1 - the planner's TE1 round-2
    gate (sat >= 85 % of v1) and the TE2 check that a gain darkened the crown rather
    than greying it."""
    c = np.asarray(Image.open(path).convert('RGB'), dtype=np.float32) / 255.0
    mx, mn = c.max(axis=-1), c.min(axis=-1)
    return np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0.0)


def luma(path: str) -> np.ndarray:
    a = np.asarray(Image.open(path).convert('RGB'), dtype=np.float32)
    # Rec.709 luma, sRGB code values (the same weighting the shot checks use).
    return a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    diff = 12.0
    if '--diff' in sys.argv:
        diff = float(sys.argv[sys.argv.index('--diff') + 1])
    if len(args) != 2:
        print(__doc__)
        return 2
    a = luma(args[0])   # v1 (today's trees)
    b = luma(args[1])   # ez (the ez-tree grove)
    if a.shape != b.shape:
        print(f'shape mismatch {a.shape} vs {b.shape}')
        return 2
    moved = np.abs(a - b) > diff
    h = a.shape[0]
    grass_a = float(np.median(a[int(h * 0.75):, :]))
    grass_b = float(np.median(b[int(h * 0.75):, :]))
    n = int(moved.sum())
    if n == 0:
        print('no changed pixels - the two arms are identical at this cam')
        return 1
    mean_a = float(a[moved].mean())
    mean_b = float(b[moved].mean())
    p95_a = float(np.percentile(a[moved], 95))
    p95_b = float(np.percentile(b[moved], 95))
    print(f'changed px        {n}  ({100.0 * n / a.size:.1f} % of frame)')
    print(f'grass (bottom 25 %)  v1 {grass_a:6.1f}   ez {grass_b:6.1f}   '
          f'delta {100.0 * (grass_b / grass_a - 1.0):+.1f} %')
    print(f'leaf mean luma       v1 {mean_a:6.1f}   ez {mean_b:6.1f}   '
          f'ez/v1 {100.0 * mean_b / mean_a:6.1f} %')
    print(f'leaf p95 luma        v1 {p95_a:6.1f}   ez {p95_b:6.1f}   '
          f'ez/v1 {100.0 * p95_b / p95_a:6.1f} %')
    sat_a = float(saturation(args[0])[moved].mean())
    sat_b = float(saturation(args[1])[moved].mean())
    print(f'leaf mean sat        v1 {100.0 * sat_a:6.1f} %  ez {100.0 * sat_b:6.1f} %  '
          f'ez/v1 {100.0 * sat_b / max(sat_a, 1e-6):6.1f} %')
    print(f'whiter than sunlit grass: leaf mean / grass mean   v1 '
          f'{mean_a / grass_a:.2f}   ez {mean_b / grass_b:.2f}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
