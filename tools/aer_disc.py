#!/usr/bin/env python3
"""aer_disc.py - FIX.1 (docs/realism/R2_FIX.md): measure the two aerial artefacts.

The aer1 plate has (a) bright 1-2 px green DASHES over a near-black sward and (b) a
hard-edged lighter DISC under the camera. Both are edge phenomena, so both are
measured as edges, not as averages:

  lum    - mean luminance of the SWARD pixels only (mask G > B: the sea and the sky
           are blue, the meadow is not). The gate is real/live in 0.85-1.05.
  dash   - |laplacian| (the 3x3 discrete one): its percentiles, and with `--live`
           the share of sward px above 3x live's p95. The gate is <= 1.5x live's.
  step   - the biggest luminance jump inside a 21 px window, per sampled row and
           column, as a share of the LOCAL mean (a 101 px box around the window,
           not the line mean: at aer1 the left of every row is sea, which made the
           first version of this tool print 400 % "steps" at the coastline). The
           brief's disc gate is "a 21-px profile across where the disc edge was has
           a step <= 5 % of the mean", so a hard circle scores tens of % and a soft
           tonal gradient near 0. Windows whose +-10 px are not >= 90 % sward are
           skipped - the coast is a real edge and not the thing under test.

No world geometry is assumed: the disc edge is found as an edge and its (line, pos)
is printed so the radius can be traced back to the shader constant.

usage: python3 tools/aer_disc.py plate.png --live live.png [--sky 0.30] [--rows 12]
"""
from __future__ import annotations

import argparse
import sys

import numpy as np
from PIL import Image

K3 = np.array([[0, 1, 0], [1, -4, 1], [0, 1, 0]], dtype=np.float32)


def rgb(path: str) -> np.ndarray:
    return np.asarray(Image.open(path).convert("RGB"), dtype=np.float32)


def parts(path: str, sky: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(luminance, sward mask, laplacian) cropped below the `sky` band of the frame."""
    a = rgb(path)
    y0 = int(a.shape[0] * sky)
    a = a[y0:, :, :]
    h, w, _ = a.shape
    l = a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722
    # sward = green clearly over blue AND over red, and not a blown-out pixel: the
    # sea (B > G) and the rocks (R ~ G) must not pass, or their edges score as disc.
    mask = (a[..., 1] > a[..., 2] + 8.0) & (a[..., 1] > a[..., 0] + 8.0) & (l < 200.0)
    pad = np.pad(l, 1, mode="edge")
    lap = np.zeros_like(l)
    for i in range(3):
        for j in range(3):
            lap += K3[i, j] * pad[i : i + h, j : j + w]
    return l, mask, np.abs(lap)


def box5(v: np.ndarray) -> np.ndarray:
    """Cheap 5-px box blur - a single dash must not masquerade as an edge.
    Edge-padded: a zero-padded convolve invents a dark frame border that scores as
    the biggest step in the picture."""
    p = np.pad(v, 2, mode="edge")
    return (p[:-4] + p[1:-3] + p[2:-2] + p[3:-1] + p[4:]) / 5.0


def local_mean(v: np.ndarray, k: int = 101) -> np.ndarray:
    c = np.concatenate([[0.0], np.cumsum(v, dtype=np.float64)])
    n = v.size
    lo = np.clip(np.arange(n) - k // 2, 0, n)
    hi = np.clip(np.arange(n) + k // 2 + 1, 0, n)
    return (c[hi] - c[lo]) / np.maximum(hi - lo, 1)


def line_steps(line: np.ndarray, mask: np.ndarray) -> tuple[float, int]:
    """Max |mean(left 5 of a 21 px window) - mean(right 5)| / local mean, and where."""
    w = line.size
    if w < 140:
        return 0.0, 0
    s = box5(line)
    lm = np.maximum(local_mean(line), 1.0)
    m = box5(mask.astype(np.float32))  # fraction of sward in a 5 px box
    idx = np.arange(140, w - 140)  # the frame border is a haze/vignette, not a disc
    left = s[idx[:, None] + np.arange(-10, -5)].mean(axis=1)
    right = s[idx[:, None] + np.arange(5, 10)].mean(axis=1)
    left_ok = m[idx[:, None] + np.arange(-10, 6)].min(axis=1) > 0.9
    right_ok = m[idx[:, None] + np.arange(5, 11)].min(axis=1) > 0.9
    both = left_ok & right_ok
    step = np.where(both, np.abs(left - right) / lm[idx] * 100.0, 0.0)
    j = int(np.argmax(step))
    return float(step[j]), int(idx[j])


def profile(img: np.ndarray, mask: np.ndarray, n: int) -> list[tuple[float, int, int]]:
    h, w = img.shape
    out: list[tuple[float, int, int]] = []
    lines = np.linspace(0, h - 1, n).astype(int)
    for y in lines:
        share, x = line_steps(img[y].astype(np.float32), mask[y])
        out.append((share, int(y), int(x)))
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("images", nargs="+")
    ap.add_argument("--sky", type=float, default=0.30, help="frame fraction that is sky/sea")
    ap.add_argument("--rows", type=int, default=12, help="lines sampled per axis")
    ap.add_argument("--live", default="", help="live plate: its sward |lap| p95 is the dash yardstick")
    args = ap.parse_args()

    ref = 0.0
    if args.live:
        _, m0, lap0 = parts(args.live, args.sky)
        ref = float(np.percentile(lap0[m0], 95))
        print(f"live p95 |lap| = {ref:.2f}   (dash gate: share above {3 * ref:.2f})")

    for path in args.images:
        l, mask, lap = parts(path, args.sky)
        if mask.sum() < 1000:  # the cam frames no meadow (all sea/rock): nothing to gate
            print(f"\n{path}\n  no sward pixels in the sampled band ({int(mask.sum())})")
            continue
        sward = l[mask]
        rows = sorted(profile(l, mask, args.rows), reverse=True)
        cols = sorted(profile(l.T.copy(), mask.T.copy(), args.rows), reverse=True)
        print(f"\n{path}")
        print(
            f"  sward px {mask.mean() * 100:5.1f} %  mean lum {sward.mean():6.2f}"
            f"  p50 {np.percentile(sward, 50):6.2f}"
        )
        print(
            f"  |lap| p50 {np.percentile(lap[mask], 50):5.2f}"
            f"  p95 {np.percentile(lap[mask], 95):5.2f}"
            f"  p99 {np.percentile(lap[mask], 99):5.2f}"
        )
        if ref > 0:
            share = float((lap[mask] > 3.0 * ref).mean()) * 100.0
            print(f"  dash share (> 3x live p95): {share:7.4f} % of sward")
        worst = sorted([("row", *r) for r in rows[:4]] + [("col", *c) for c in cols[:4]],
                       key=lambda t: t[1], reverse=True)
        print("  worst 21px steps (share of local mean, then line, pos):")
        for axis, share, a, b in worst[:4]:
            if axis == "row":
                print(f"    row y={a:5d} x={b:5d}  {share:6.2f} %")
            else:
                print(f"    col x={a:5d} y={b:5d}  {share:6.2f} %")
    return 0


if __name__ == "__main__":
    sys.exit(main())
