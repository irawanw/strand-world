#!/usr/bin/env python3
"""bark_clean.py - take the moss and the knots out of the scanned oak bark (OAK2-SC2c).

User 08:34: "we can use image but make sure no repeat pattern include moss and center circle,
cracked, bump etc for macro detail". The scan is a good bark photograph with three things in it
that MUST NOT repeat across a tree: a green moss streak, three round knots, and large light/dark
zones. All three come out here; moss, knots and macro variation come back in the engine as RULES
(config/oakBark.ts + the lab), so they land where a tree actually has them.

What it does, in order, to all FOUR maps with the SAME masks:
 1. MOSS (hue mask: G > R by a margin and saturation above the bark's own grey-brown) is recoloured
    to the local bark colour - the median-ish colour of a 31 px neighbourhood of NON-moss pixels -
    while keeping the pixel's own luminance detail, so the grain survives.
 2. KNOTS (the three round scars the user named, plus any dark round blob of DoG response) are
    patch-copied from one quarter-tile up/down with a feathered seam, so the vertical cracks run
    through where the knot was. cv2 is not installed on this box, and a patch-copy is the better
    inpaint here anyway: TELEA blurs, bark must keep its grain.
 3. LARGE-SCALE ZONES are divided out of the colour only: c / blur(c, sigma = W/6) * mean. What is
    left is fine detail, which hex-tiling can hide; the big variation comes from the rule term.

Outputs into src/assets/hero/: oak_scan_clean_{color,normal,rough,ao}_1k.jpg and
oak_scan_clean_mask.png (moss|knot, white = cleaned) for review. Deterministic: same input, same
bytes out. Run: python3 tools/bark_clean.py [--src src/assets/hero]

How to change safely: the masks are the contract - everything downstream (the repeat gate in
tools/oak_luma.py, the moss rule) reads their effect on the plate, so change a threshold, re-run,
and re-shoot rather than editing the images by hand.
"""

import argparse
import os
import sys

import numpy as np
from PIL import Image

# The three round knots the user pointed at, as fractions of the tile (x, y, radius).
KNOTS = [(0.62, 0.58, 0.062), (0.84, 0.53, 0.052), (0.09, 0.72, 0.055)]
KNOT_SEARCH_MAX = 0.09  # px radius cap for the automatic dark-blob pass
MOSS_MARGIN = 0.035  # how much greener than red a texel must be to count as moss
MOSS_SAT = 0.10  # and how saturated, above the bark's own grey-brown
BLOB_DARK = 0.13  # a knot is this much darker than its own neighbourhood
# The scan is a sunlit photograph: its own colour sits warm, and the plate measured G/R 0.762 against
# the review's 0.82-0.88 grey-brown band. One balance multiply, measured on the plate, not a curve.
GREY_BALANCE = (0.94, 1.05, 1.0)


def box(a: np.ndarray, r: int) -> np.ndarray:
    """Separable box blur with wrap edges (the tile repeats, so must the blur). Length-preserving:
    the running sum is prefixed with a zero row/column so a window of `k` sums exactly k texels."""
    k = 2 * r + 1
    pad = np.pad(a, ((0, 0), (r, r), (0, 0)), mode='wrap')
    c = np.cumsum(pad, axis=1, dtype=np.float64)
    c = np.concatenate([np.zeros((c.shape[0], 1, c.shape[2])), c], axis=1)
    out = (c[:, k:, :] - c[:, :-k, :]) / k
    pad = np.pad(out, ((r, r), (0, 0), (0, 0)), mode='wrap')
    c = np.cumsum(pad, axis=0, dtype=np.float64)
    c = np.concatenate([np.zeros((1, c.shape[1], c.shape[2])), c], axis=0)
    return (c[k:, :, :] - c[:-k, :, :]) / k


def gauss(a: np.ndarray, sigma: float) -> np.ndarray:
    """Three box blurs ~ a Gaussian (Box-Muller); wrap edges again."""
    r = max(1, int(round(sigma * 0.6)))
    return box(box(box(a, r), r), r)


def masks(rgb: np.ndarray, w: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(moss, knots, feathered knot weight). Moss is a hue test; knots are the named circles plus
    any dark round blob of the right size."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx = rgb.max(axis=2)
    mn = rgb.min(axis=2)
    sat = (mx - mn) / np.maximum(mx, 1e-4)
    moss = (g > r + MOSS_MARGIN) & (g > b + MOSS_MARGIN) & (sat > MOSS_SAT)
    moss = box(moss.astype(np.float64)[..., None], 2)[..., 0] > 0.25  # drop single-texel speckle
    lum = rgb @ np.array([0.2126, 0.7152, 0.0722])
    fine = lum - gauss(lum[..., None], w / 22.0)[..., 0]  # a DoG: round blobs answer, cracks do not
    dark = lum - gauss(lum[..., None], w / 60.0)[..., 0]
    knots = np.zeros_like(moss)
    for kx, ky, kr in KNOTS:
        cx, cy, rad = kx * w, ky * w, kr * w
        yy, xx = np.mgrid[0:w, 0:w]
        knots |= ((xx - cx) ** 2 + (yy - cy) ** 2) < rad * rad
    blobs = (fine < -BLOB_DARK) & (dark < -BLOB_DARK * 0.6)
    blobs &= lum < np.quantile(lum, 0.35)  # only the dark end of the bark's own range
    blobs = box(blobs.astype(np.float64)[..., None], 6)[..., 0] > 0.55  # round, filled, ~30 px+
    knots |= blobs
    feather = np.clip(box(knots.astype(np.float64)[..., None], 5)[..., 0] * 2.2, 0.0, 1.0)
    return moss, knots, feather


def patch_copy(a: np.ndarray, feather: np.ndarray, dy: int) -> np.ndarray:
    """Fill the feathered region with the strip one quarter-tile up, so the vertical cracks carry on."""
    out = a.copy()
    src = np.roll(a, dy, axis=0)
    for c in range(a.shape[2]):
        out[..., c] = out[..., c] * (1 - feather) + src[..., c] * feather
    return out


def clean_colour(rgb: np.ndarray, moss: np.ndarray, feather: np.ndarray, w: int) -> np.ndarray:
    """Recolour the moss to the local bark, keep the luminance detail, then patch-copy the knots."""
    keep = (~moss)[..., None]
    num = box(rgb * keep, 15)
    den = np.maximum(box(keep, 15), 1e-3)
    local = num / den  # the bark colour around each moss texel
    lum = rgb @ np.array([0.2126, 0.7152, 0.0722])
    lumLocal = local @ np.array([0.2126, 0.7152, 0.0722])
    gain = lum / np.maximum(lumLocal, 1e-3)  # the grain the moss was sitting on
    out = np.clip(local * gain[..., None], 0, 1)
    out = np.where(moss[..., None], out, rgb)
    out = patch_copy(out, feather, -w // 4)
    bg = np.maximum(gauss(out, w / 6.0), 1e-3)  # the large zones the user does not want repeated
    mean = out.reshape(-1, 3).mean(axis=0)
    return np.clip(out / bg * mean * np.array(GREY_BALANCE), 0, 1)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', default='src/assets/hero')
    args = ap.parse_args()
    d = args.src
    names = {'color': 'oak_color_1k.jpg', 'normal': 'oak_normal_1k.jpg', 'rough': 'oak_roughness_1k.jpg', 'ao': 'oak_ao_1k.jpg'}
    imgs = {k: np.asarray(Image.open(os.path.join(d, v)).convert('RGB')).astype(np.float64) / 255.0 for k, v in names.items()}
    w = imgs['color'].shape[0]
    moss, knots, feather = masks(imgs['color'], w)
    stats = {'moss': float(moss.mean()), 'knots': float(knots.mean())}
    out = {'color': clean_colour(imgs['color'], moss, feather, w)}
    for k in ('normal', 'rough', 'ao'):
        out[k] = patch_copy(patch_copy(imgs[k], feather, -w // 4), feather, w // 4)
    n = out['normal'] * 2 - 1
    ln = np.maximum(np.linalg.norm(n, axis=2), 1e-4)[..., None]  # a patch seam must not un-normalise
    out['normal'] = np.clip((n / ln + 1) * 0.5, 0, 1)
    for k, arr in out.items():
        arr = (np.clip(arr, 0, 1) * 255 + 0.5).astype(np.uint8)
        Image.fromarray(arr).save(os.path.join(d, f'oak_scan_clean_{k}_1k.jpg'), quality=92)
    mask = np.clip((moss * 128 + knots * 255), 0, 255).astype(np.uint8)
    Image.fromarray(mask).save(os.path.join(d, 'oak_scan_clean_mask.png'))
    before = imgs['color'].reshape(-1, 3).std(axis=0)
    after = out['color'].reshape(-1, 3).std(axis=0)
    print(f'bark_clean: {w}x{w}, moss {100 * stats["moss"]:.1f} %, knots {100 * stats["knots"]:.1f} % of texels')
    print(f'  colour std before {np.round(before, 3)} after {np.round(after, 3)} (large zones divided out)')
    print(f'  wrote oak_scan_clean_{{color,normal,rough,ao}}_1k.jpg + oak_scan_clean_mask.png into {d}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
