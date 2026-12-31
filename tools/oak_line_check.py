#!/usr/bin/env python3
"""oak_line_check.py - SC2e gates for the two artefacts the planner pointed at (09:16).

(1) LUMA STEP across a horizontal line on the trunk: the row-to-row change in mean luma over the middle
    columns of the plate. The hard edge across the trunk in `full` at ~1/5 of the tree height was a step
    of ~24 code values; the gate is < 4. Pass a plate where the trunk fills the frame (`trunk2m`) for the
    clean number, and `full` for the one the review sees.
(2) HAIRLINES: a high-pass (a - box3) and the longest near-straight run of pixels above `thresh` sigma,
    scanned horizontally, vertically and along both diagonals. A hex-cell border, a ring seam or a
    start-ring T-junction crack is exactly that: 1 px wide, tens of px long, brighter than any bark
    detail. Gate: zero runs at or above --min-run.

    usage: tools/oak_line_check.py PLATE.png [--min-run 40] [--thresh 3.0] [--cols 0.2 0.8]
"""
import sys

import numpy as np
from PIL import Image


def arg(name, default=None, cast=float):
    return cast(sys.argv[sys.index(name) + 1]) if name in sys.argv else default


def box(a, w):
    """Separable wrap box blur, length preserving (the same running-sum trick as bark_clean.py)."""
    w = int(w)
    out = a
    for ax in (0, 1):
        n = a.shape[ax]
        pad = (a.shape[0], 1) if ax else (1, a.shape[1])
        # wrap: the tile repeats, so the window may run off the edge and come back
        ext = np.concatenate([out, np.take(out, np.arange(0, w - 1), axis=ax)], axis=ax)
        c = np.cumsum(np.concatenate([np.zeros(pad), ext], axis=ax), axis=ax)
        idx = np.arange(w, w + n)
        out = (np.take(c, idx, axis=ax) - np.take(c, idx - w, axis=ax)) / w
    return out


def longest_run(mask, dy, dx):
    """Longest straight run of True along direction (dy, dx), measured from every start pixel."""
    h, w = mask.shape
    best = 0
    for y in range(h):
        for x in range(w):
            if not mask[y, x]:
                continue
            py, px = y - dy, x - dx
            if 0 <= py < h and 0 <= px < w and mask[py, px]:
                continue  # not the start of a run
            n, yy, xx = 0, y, x
            while 0 <= yy < h and 0 <= xx < w and mask[yy, xx]:
                n += 1
                yy += dy
                xx += dx
            best = max(best, n)
    return best


def main():
    plate = sys.argv[1]
    min_run = int(arg("--min-run", 40))
    thresh = arg("--thresh", 3.0)
    ci = sys.argv.index("--cols") + 1 if "--cols" in sys.argv else -1
    ca, cb = (float(sys.argv[ci]), float(sys.argv[ci + 1])) if ci > 0 else (0.2, 0.8)
    rgb = np.asarray(Image.open(plate).convert("RGB")).astype(float)
    h, w, _ = rgb.shape
    lum = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]

    # The trunk column only: sky and grass rows are excluded, or the "biggest step" is the ground line
    # and every toggle in a bisect reads identical (that is how the SC2e table came out flat).
    rr, gg, bb = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    bark = ~(((bb > rr + 18) & (bb > gg + 10)) | ((gg > rr + 14) & (gg > bb + 14)))
    x0, x1 = int(w * ca), int(w * cb)
    band = lum[:, x0:x1]
    isbark = bark[:, x0:x1].mean(axis=1) > 0.95
    step = np.abs(np.diff(band.mean(axis=1)))
    ok = isbark[1:] & isbark[:-1]
    step = np.where(ok, step, 0.0)
    order = np.argsort(step)[::-1][:3]
    top = "  ".join(f"{step[i]:.1f}@{100 * (i + 1) / h:.0f}%h" for i in sorted(order, key=lambda i: step[i], reverse=True))
    print(f"luma step on the trunk ({int(100*(cb-ca))}% of columns, {100 * ok.mean():.0f}% of rows bark): biggest {top}  (gate < 4)")

    hp = np.abs(lum - box(lum, 3.0))
    sd = hp.std()
    # Only INTERIOR bark can carry a hairline: the horizon and the grass/sky edge are real long edges in
    # the scene, not artefacts, so a pixel counts only when its own 7-row neighbourhood is all bark.
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    sky = (b > r + 18) & (b > g + 10)
    grass = (g > r + 14) & (g > b + 14)
    barkish = (~sky) & (~grass)
    frac = box(barkish.astype(float), 7.0)
    mask = (hp > thresh * sd) & (frac > 0.95)
    runs = {d: longest_run(mask, *d) for d in ((0, 1), (1, 0), (1, 1), (1, -1))}
    worst = max(runs.values())
    print(
        f"hairline runs >= {min_run}px at {thresh} sigma: "
        + "  ".join(f"{name} {n}" for name, n in zip(("horiz", "vert", "diag", "anti"), runs.values()))
        + f"  -> {'OK' if worst < min_run else 'FAIL'} ({worst}px)"
    )


if __name__ == "__main__":
    main()
