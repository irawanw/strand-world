#!/usr/bin/env python3
"""oak_luma.py - the OAK1 crown-light meter (docs/arch/OAK1_BRIEF.md L2).

WHAT IT MEASURES, AND WHY IT NEEDS NO GUESSING. The lab shoots each view twice
(`oak_lab_shots.sh <tag> --pair`): once as the tree stands, once with the crown
hidden (`window.__LAB.setLeaves(false)`). The crown and the shadow it casts are the
ONLY pixels that differ - 93 % of a `full` pair is byte-identical - so the crown mask
is the difference itself. No colour guessing, no segmentation, no threshold tuning
beyond one "did this pixel move at all" cut.

THE ONE JUDGEMENT CALL. That same difference also flags the crown's SHADOW on the
ground, which is not crown and would drag the mean dark. The shadow is a separate
blob - the crown does not touch it, because the trunk between them never moves - so
the mask keeps the LARGEST moved blob and drops the rest. Both counts are printed, so
the drop is visible and auditable, and `--all-blobs` keeps everything. (Largest, not
topmost: the topmost moved pixel is a single antialiased leaf tip, and its blob is one
pixel - the first version of this tool kept that speck and reported the crown of a
dot.)

Columns match ~/voxel_3js/strand_refs/oak_1115/NOTES.md (sRGB code values, Rec.709
luma, as measured there): crown mean, p10/p50/p90, crown/ground, trunk mean, G/R.
`ground` is the bottom band of the frame (the meadow the refs measured against);
NOTES.md used sunlit grass, so `ground p90` is printed too - in `full` the band is
sunlit and the two agree, in a low-sun frame they do not.

Usage: tools/oak_luma.py <tag> [--views full,field] [--diff 12] [--all-blobs]
                       [--dir /var/www/strand/review/oak1] [--json]
Output: one block per view, then a JSON line. Reads plates; writes nothing.
"""
from __future__ import annotations

import argparse
import math
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

# The reference targets, from NOTES.md (the user's own photos, local only - the
# numbers are the measurement, the photos never leave this box).
REF = {
    'ratio': 'ref1 0.41 .. ref9 0.65',
    'spread': 'ref1 15..134, ref9 21..98',
    'trunk': 'ref1 mean 40 (p50 18), ref9 48',
    'gr': 'ref 0.82-0.88'
}


def rgb(path: Path) -> np.ndarray:
    return np.asarray(Image.open(path).convert('RGB'), dtype=np.float32)


def luma(a: np.ndarray) -> np.ndarray:
    """Rec.709 luma over sRGB code values - the weighting NOTES.md and the shot
    checks both use, so a number here is comparable with a number there."""
    return a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722


def crown_mask(leaf: np.ndarray, bare: np.ndarray, diff: float, all_blobs: bool):
    """(mask, moved pixels, kept pixels). The pair difference, then - unless asked
    not to - only the blob that contains the topmost moved pixel."""
    moved = np.abs(leaf - bare).max(axis=-1) > diff
    if not moved.any():
        return moved, 0, 0
    if all_blobs:
        return moved, int(moved.sum()), int(moved.sum())
    labels, n = ndimage.label(moved)
    if n == 1:
        return moved, int(moved.sum()), int(moved.sum())
    areas = ndimage.sum(np.ones_like(labels, dtype=np.int32), labels, index=range(1, n + 1))
    out = labels == (int(np.argmax(areas)) + 1)
    return out, int(moved.sum()), int(out.sum())


def trunk_box(mask: np.ndarray, lum: np.ndarray, ground: float, w: int, h: int):
    """The bare trunk: the central column from the crown's lower edge down to the
    ground. The bottom end is found, not guessed - the walk stops at the first row that
    reads as the frame's own grass (within a quarter of the bottom band's luma), which
    is the tree's ground contact. Without that stop the box ran to the frame bottom and
    averaged grass into the trunk (102.6 instead of 47 on the first plate). Returns
    (x0, x1, y0, y1) or None when the view frames no trunk (`bark` and `trunkUp` fill
    the frame with bark and are measured whole instead)."""
    rows = np.nonzero(mask.any(axis=1))[0]
    if len(rows) == 0:
        return None
    y0 = int(rows[-1]) + 2
    x0, x1 = int(w * 0.48), int(w * 0.52)
    col = lum[y0:h, x0:x1].mean(axis=1)
    near = np.abs(col - ground) < 0.25 * ground
    y1 = h
    for i, is_grass in enumerate(near):
        if bool(is_grass):
            y1 = y0 + i
            break
    if y1 - y0 < 6:
        return None
    return x0, x1, y0, y1


def measure(tag: str, view: str, d: Path, diff: float, all_blobs: bool) -> dict:
    leaf, bare = rgb(d / f'{tag}_{view}.png'), rgb(d / f'{tag}_{view}_noleaf.png')
    if leaf.shape != bare.shape:
        raise SystemExit(f'{view}: pair shape mismatch - not the same cam')
    h, w = leaf.shape[:2]
    mask, moved, kept = crown_mask(leaf, bare, diff, all_blobs)
    bare_lum = luma(bare)
    lum = luma(leaf)[mask]
    band = luma(leaf)[int(h * 0.9):, :]
    out = {
        'view': view,
        'identicalPct': round(100 * float((np.abs(leaf - bare).max(-1) < 1e-6).mean()), 1),
        'movedPct': round(100 * moved / (w * h), 2),
        'crownPct': round(100 * kept / (w * h), 2),
        'crownMean': round(float(lum.mean()), 1) if kept else None,
        'crownP10': round(float(np.percentile(lum, 10)), 1) if kept else None,
        'crownP50': round(float(np.percentile(lum, 50)), 1) if kept else None,
        'crownP90': round(float(np.percentile(lum, 90)), 1) if kept else None,
        # L3 added this column. The refs' dark interior is DARK LEAVES; here a pixel
        # can also go dark because the crown is see-through and something dark is
        # behind it, so this is the number that says 'the crown is opening up into
        # holes', which p10 on its own cannot tell you.
        'darkPct': round(100 * float((lum < 20.0).mean()), 1) if kept else None,
        # L3, the second half of that question: WHAT is behind the dark pixels. The
        # same pair gives it for free - `bare` is the frame with the crown hidden, so
        # the luma of the bare plate under the mask is the background. A dark pixel
        # over a BRIGHT background is a dark leaf (good, that is the ref's interior);
        # a dark pixel over a dark background is a hole showing shadowed ground, and
        # no crown-light value can fix that - it is a coverage/shape problem (L6).
        'darkBackMean': (
            round(float(bare_lum[mask][lum < 20.0].mean()), 1)
            if kept and (lum < 20.0).any() else None),
        'groundMean': round(float(band.mean()), 1),
        'groundP90': round(float(np.percentile(band, 90)), 1),
    }
    out['ratio'] = round(out['crownMean'] / out['groundMean'], 3) if kept else None
    box = trunk_box(mask, luma(leaf), out['groundMean'], w, h)
    if box:
        x0, x1, y0, y1 = box
        patch = leaf[y0:y1, x0:x1]
        out['trunkBox'] = [x0, x1, y0, y1]
        out['trunkMean'] = round(float(luma(patch).mean()), 1)
        out['trunkP50'] = round(float(np.percentile(luma(patch), 50)), 1)
        out['trunkGR'] = round(float(patch[..., 1].mean() / patch[..., 0].mean()), 3)
    else:
        # L4: `bark` and `trunkUp` fill the frame with bark, so there is no crown row to
        # start a column from. Fall back to a CENTRE PATCH - a fixed box, printed with
        # the number, so the read is auditable rather than guessed per frame. Only the
        # two bark views should be read from it; in `full` the same box is leaves.
        # Low and narrow: `trunkUp` looks UP the trunk, so the middle of its frame is
        # sky and only the bottom is guaranteed bark - where the trunk is widest.
        x0, x1, y0, y1 = int(w * 0.45), int(w * 0.54), int(h * 0.72), int(h * 0.92)
        patch = leaf[y0:y1, x0:x1]
        out['trunkBox'] = [x0, x1, y0, y1]
        out['trunkPatch'] = True
        out['trunkMean'] = round(float(luma(patch).mean()), 1)
        out['trunkP50'] = round(float(np.percentile(luma(patch), 50)), 1)
        out['trunkGR'] = round(float(patch[..., 1].mean() / patch[..., 0].mean()), 3)
    return out


def report(r: dict) -> None:
    print(f"--- {r['view']}  (pair {r['identicalPct']} % identical, crown "
          f"{r['crownPct']} % of the frame of {r['movedPct']} % moved)")
    if r['crownMean'] is None:
        # L4: `bark` frames no crown at all, and it is exactly the view whose TRUNK read
        # matters - so print the trunk lines instead of returning here.
        print('    no crown in this frame')
    else:
        print(f"    crown mean {r['crownMean']:6.1f}   p10 {r['crownP10']:5.1f} "
              f"p50 {r['crownP50']:5.1f} p90 {r['crownP90']:6.1f}   (target {REF['spread']})")
        print(f"    crown pixels under luma 20: {r['darkPct']} %  "
              f"(of {r['crownPct']} % crown area)")
        if r['darkPct'] and r['darkBackMean'] is not None:
            # The read: high (bright grass/sky behind) = dark LEAVES, which is what the
            # refs' interior is; low = the crown is thin and we are seeing the ground.
            print(f"    ... behind those dark pixels the bare plate reads "
                  f"{r['darkBackMean']:5.1f}  "
                  f"({'dark LEAVES' if r['darkBackMean'] > 40 else 'HOLES - thin coverage'})")
        print(f"    ground mean {r['groundMean']:6.1f}  (p90 {r['groundP90']:6.1f})   "
              f"crown/ground {r['ratio']:.3f}   (target {REF['ratio']})")
    if r['trunkBox']:
        tag = 'trunk PATCH' if r.get('trunkPatch') else 'trunk mean'
        print(f"    {tag} {r['trunkMean']:6.1f} (p50 {r['trunkP50']:5.1f})  "
              f"G/R {r['trunkGR']:.3f}   "
              f"box x{r['trunkBox'][0]}-{r['trunkBox'][1]} y{r['trunkBox'][2]}-{r['trunkBox'][3]}   "
              f"(target {REF['trunk']} / {REF['gr']})")
    else:
        print('    trunk: no clean box in this frame')


def repeat_check(path: Path, px_per_m: float, lo_m: float, hi_m: float) -> dict:
    """Two bands, because bark has structure by design: the PLATE PITCH (the distance between
    furrows, ~5-10 cm) correlates strongly and that is not tiling, while anything beyond ~20 cm is a
    shape repeating down the trunk - the tiled JPEG, or a ring round a limb. The gate the brief sets
    (no peak > 0.5 beyond 10 cm) is reported on the far band, and the near band is printed too so the
    number cannot hide behind a definition."""
    """Autocorrelation of a bark crop - the SC2b repeat gate (brief 06:45): no secondary peak above
    0.5 at any offset beyond 10 cm. The tiled 1 k JPEG sat at ~0.6 every ~0.6 m, which is exactly the
    'same squiggle down the trunk' the planner saw in l10pub_bark, and a closed ring shows up the same
    way (a peak at one circumference). Computed by FFT so every offset in the band is checked, not a
    few sampled ones.

    px_per_m comes from the view's own framing: the bark view looks from backM with fovDeg vertical,
    so one pixel is 2*backM*tan(fov/2)/plateHeight metres."""
    a = rgb(path)
    h0, w0 = a.shape[0], a.shape[1]
    # The trunk column only: the sky/grass horizon at the sides would dominate the autocorrelation.
    g = luma(a[int(h0 * 0.10):int(h0 * 0.60), int(w0 * 0.40):int(w0 * 0.60)]).astype('float64')
    g -= g.mean()
    H, W = g.shape
    F = np.fft.rfft2(g, s=(2 * H, 2 * W))
    ac = np.fft.irfft2(F * np.conj(F), s=(2 * H, 2 * W))
    ac /= ac[0, 0]
    lo, hi = int(lo_m * px_per_m), min(int(hi_m * px_per_m), min(H, W) - 1)
    near_px, far_px = int(0.20 * px_per_m), hi
    best, bx, by = -9.0, 0, 0
    near, nx_, ny_ = -9.0, 0, 0
    for dy in range(0, hi + 1):
        for dx in range(0, hi + 1):
            if dy == 0 and dx == 0:
                continue
            r = math.hypot(dx, dy)
            if r < lo or r > hi:
                continue
            v = float(ac[dy, dx])
            if r >= near_px and v > best:
                best, bx, by = v, dx, dy
            if r < near_px and v > near:
                near, nx_, ny_ = v, dx, dy
    return {
        'cropPx': [W, H], 'pxPerM': px_per_m, 'bandCm': [lo_m * 100, hi_m * 100],
        'peak': best, 'peakOffsetCm': math.hypot(bx, by) / px_per_m * 100,
        'peakLagPx': [bx, by], 'gate': best <= 0.5,
        'pitchPeak': near, 'pitchPeakCm': math.hypot(nx_, ny_) / px_per_m * 100,
    }


def main() -> int:
    ap = argparse.ArgumentParser(prog='oak_luma.py')
    ap.add_argument('tag')
    ap.add_argument('--views', default='full,field')
    ap.add_argument('--diff', type=float, default=12.0)
    ap.add_argument('--all-blobs', action='store_true')
    ap.add_argument('--dir', default='/var/www/strand/review/oak1')
    ap.add_argument('--json', action='store_true')
    ap.add_argument('--repeat', default='', help='bark plate name to autocorrelate, e.g. sc2n_bark_noleaf')
    ap.add_argument('--px-per-m', type=float, default=951.0,
                    help='texels per metre of the plate: 2*backM*tan(fov/2)/plateHeight for the bark view')
    a = ap.parse_args()
    d = Path(a.dir)
    rows = []
    for view in a.views.split(','):
        view = view.strip()
        if not (d / f'{a.tag}_{view}.png').exists():
            print(f'{view}: no plate {a.tag}_{view}.png in {d}', file=sys.stderr)
            continue
        r = measure(a.tag, view, d, a.diff, a.all_blobs)
        rows.append(r)
        if not a.json:
            report(r)
    rep = None
    if a.repeat:
        f = d / f'{a.repeat}.png'
        if not f.exists():
            print(f'repeat: no plate {f}', file=sys.stderr)
        else:
            rep = repeat_check(f, a.px_per_m, 0.10, 0.60)
            print(f"    repeat autocorrelation of {a.repeat} ({rep['cropPx'][0]}x{rep['cropPx'][1]} px at "
                  f"{rep['pxPerM']:.0f} px/m): peak {rep['peak']:.3f} at {rep['peakOffsetCm']:.1f} cm "
                  f"beyond 20 cm; plate-pitch band peak {rep['pitchPeak']:.3f} at {rep['pitchPeakCm']:.1f} cm "
                  f"(gate: no peak > 0.50 beyond 10 cm) -> {'OK' if rep['gate'] else 'TILING'}")
    if a.json:
        print(json.dumps({'tag': a.tag, 'diff': a.diff, 'allBlobs': a.all_blobs, 'rows': rows, 'repeat': rep}))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
