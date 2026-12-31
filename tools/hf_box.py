#!/usr/bin/env python3
"""tools/hf_box.py - RL2.13: the HIGH-FREQUENCY (crispness) instrument on a plate box.

Purpose: one number for "this grass is crisper/sparklier than live". The user's complaint
  (11-14 05:00, as 11-12) is about the eye, not about colour: real mode's sward carries
  per-pixel contrast live does not. Colour means and histograms can both match while the
  sparkle stays, so the instrument is a spatial one: the MEAN ABSOLUTE 4-NEIGHBOUR
  LAPLACIAN divided by the MEAN LUMINANCE of the same box. The Laplacian is the classic
  Laplacian-variance sharpness measure (Pech-Pacheco et al., "Cornelisse" autofocus work),
  normalised here by the mean so a brighter frame does not read as a sharper one.
Inputs: a PNG plate (the golden plate is 1920x810, tone-mapped + sRGB-encoded, i.e. what
  the user's eye sees) and the box x0 y0 x1 y1 in pixels (x1/y1 EXCLUSIVE, numpy slice).
  The RL2.13 box is 200 300 1700 780 on that plate.
Outputs (stdout): `lap mean ratio` (and `--json` for scripts), where
  lap   = mean |4*C - (N+S+E+W)| over the box interior, grey 0..255,
  mean  = mean grey luminance over the box,
  ratio = lap / mean  = the HF contrast the planner quotes (live 0.28, real 0.43 today).
  `--variant` prints the two normalisations (raw 4*C-... vs the /(4) mean-deviation form)
  so a number can be tied back to the planner's exact instrument.
Invariants: greyscale is ITU-R BT.601 (PIL's "L"), the SAME weights a luminance luma
  channel uses; the Laplacian is never taken across the box border (no wrap, no padding),
  so the box edge costs nothing; the same PNG always gives the same three numbers.
How to change safely: if the box or the grey definition moves, every historical number in
  docs/realism/R2_FIX.md RL2.13 stops being comparable - keep BT.601 grey and the
  4-neighbour stencil, and add a variant instead of editing the default.

Usage: python3 tools/hf_box.py PLATE.png [x0 y0 x1 y1] [--json] [--variant]
       python3 tools/hf_box.py --pair LIVE.png REAL.png 200 300 1700 780
"""
import argparse
import json
import sys

import numpy as np
from PIL import Image


def grey_box(path: str, box: tuple[int, int, int, int]) -> np.ndarray:
    """BT.601 grey of the plate, cropped to the box. Raises if the plate is smaller."""
    im = Image.open(path).convert("L")
    x0, y0, x1, y1 = box
    if x1 > im.width or y1 > im.height:
        raise SystemExit(f"{path}: {im.width}x{im.height} smaller than box {box}")
    return np.asarray(im.crop(box), dtype=np.float64)


def hf(g: np.ndarray) -> dict[str, float]:
    """Mean abs 4-neighbour Laplacian, mean grey, and their ratio, on a grey patch."""
    c = g[1:-1, 1:-1]
    lap = 4.0 * c - g[:-2, 1:-1] - g[2:, 1:-1] - g[1:-1, :-2] - g[1:-1, 2:]
    mean = float(c.mean())
    lap_abs = float(np.abs(lap).mean())
    return {
        "lap": lap_abs,
        "lap_norm": lap_abs / 4.0,  # the mean-deviation form: |C - mean(neighbours)|
        "mean": mean,
        "ratio": lap_abs / mean if mean > 0 else float("inf"),
        "p50": float(np.median(c)),
        "p95": float(np.percentile(c, 95.0)),
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="HF contrast (lap/mean) of a plate box")
    ap.add_argument("plate", nargs="?", help="PNG plate")
    ap.add_argument("box", nargs="*", type=int, help="x0 y0 x1 y1 (default 200 300 1700 780)")
    ap.add_argument("--pair", nargs=2, metavar=("LIVE", "REAL"), help="two plates, print the ratio")
    ap.add_argument("--json", action="store_true", help="machine-readable line")
    ap.add_argument("--variant", action="store_true", help="print the /4 normalisation too")
    a = ap.parse_args()
    box = tuple(a.box) if a.box else (200, 300, 1700, 780)
    if len(box) != 4:
        raise SystemExit("need exactly x0 y0 x1 y1")
    if a.pair:
        live, real = (hf(grey_box(p, box)) for p in a.pair)
        print(json.dumps({"live": live, "real": real, "ratio": real["ratio"] / live["ratio"]}))
        return 0
    if not a.plate:
        raise SystemExit("need a plate (or --pair)")
    r = hf(grey_box(a.plate, box))
    if a.json:
        print(json.dumps(r))
    elif a.variant:
        print(f"{a.plate}: lap {r['lap']:.2f} lap/4 {r['lap_norm']:.2f} "
              f"mean {r['mean']:.2f} ratio {r['ratio']:.4f} p50 {r['p50']:.1f} p95 {r['p95']:.1f}")
    else:
        print(f"{a.plate}: lap {r['lap']:.2f} mean {r['mean']:.2f} ratio {r['ratio']:.4f} "
              f"p50 {r['p50']:.1f} p95 {r['p95']:.1f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
