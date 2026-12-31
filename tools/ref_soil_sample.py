#!/usr/bin/env python3
"""ref_soil_sample.py - read the ref's bare-soil colour out of the reference image.

R3d (planner 05:45): the path's soil was a pale pink-beige decal because the
albedo was a guess. The ref is the authority, so take the number from it: the
median of a rectangle that sits inside a bare patch (median, not mean, so a
flower or a shadow crossing the box cannot pull it), then sRGB -> linear,
because every albedo in this repo is linear light.

Usage:
  python3 tools/ref_soil_sample.py --img bench/review/R3_ref.png --rect 110,190,70,35
"""
import argparse

from PIL import Image


def srgb_to_linear(c):
    v = c / 255.0
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--img", required=True)
    ap.add_argument("--rect", required=True, help="x,y,w,h in the image's pixels")
    a = ap.parse_args()
    x, y, w, h = (int(v) for v in a.rect.split(","))
    px = Image.open(a.img).convert("RGB").load()
    chans = []
    for c in range(3):
        vals = sorted(px[i, j][c] for i in range(x, x + w) for j in range(y, y + h))
        chans.append(vals[len(vals) // 2])
    lin = [round(srgb_to_linear(c), 3) for c in chans]
    print(f"rect {a.rect} in {a.img}: sRGB median {chans} -> linear {lin}")
    print(f"soilAlbedo: [{lin[0]}, {lin[1]}, {lin[2]}]")


main()
