#!/usr/bin/env python3
"""lab_colour.py - numeric check of the daisy sheets: mean sRGB of the LIT PETAL
and the DOME in the photo half and in our half, plus the dark-pixel share.

Why: the eye reads a side-by-side sheet as "close enough" while the petal sits 25
levels low and grey. These are the three numbers the review keeps asking for:
  petal  - pixels that are near-white (min channel > 150, max-min < 40): the lit
           strap colour. Reported for the bright half (lit) and the dim half
           (shade), because the shade must not go beige (R must not exceed B).
  dome   - gold pixels (R > 120, R-B > 60, G < R): the cap colour.
  dark   - share of pixels under luminance 12: the black-star / black-tooth test.

Usage: lab_colour.py [sheet ...]   (default: the four daisy_*_vs_ref sheets)
Sheets are 1600x800: photo left, ours right (see tools/lab_sheets.py).
"""
import sys
import numpy as np
from PIL import Image

SHEETS = sys.argv[1:] or [
    'bench/review/daisy_head_vs_ref.png',
    'bench/review/daisy_dome_vs_ref.png',
    'bench/review/daisy_petal_vs_ref.png',
    'bench/review/daisy_side_vs_ref.png',
]


def stats(rgb: np.ndarray) -> dict:
    r = rgb[..., 0].astype(np.int16)
    g = rgb[..., 1].astype(np.int16)
    b = rgb[..., 2].astype(np.int16)
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    mx = np.maximum(np.maximum(r, g), b)
    mn = np.minimum(np.minimum(r, g), b)
    petal = (mn > 150) & (mx - mn < 40)
    lit = petal & (lum > 190)
    shade = petal & (lum <= 190)
    dome = (r > 120) & (r - b > 60) & (g < r)
    out = {}
    for name, m in (('petal', lit), ('shade', shade), ('dome', dome)):
        n = int(m.sum())
        out[name] = (n, None if n < 40 else (
            round(float(r[m].mean())), round(float(g[m].mean())), round(float(b[m].mean()))))
    out['dark'] = float((lum < 12).mean() * 100)
    return out


for path in SHEETS:
    im = np.asarray(Image.open(path).convert('RGB'))
    left, right = stats(im[:, : im.shape[1] // 2]), stats(im[:, im.shape[1] // 2:])
    print(path.split('/')[-1])
    for k in ('petal', 'shade', 'dome'):
        ln, lv = left[k]
        rn, rv = right[k]
        fmt = lambda n, v: f"{n:6d} px " + ('-' if v is None else f'({v[0]:3d},{v[1]:3d},{v[2]:3d})')
        print(f'  {k:6s} photo {fmt(ln, lv)}   ours {fmt(rn, rv)}')
    print(f'  dark   photo {left["dark"]:5.1f} %   ours {right["dark"]:5.1f} %')
