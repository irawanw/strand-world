#!/usr/bin/env python3
"""bake_globe.py - the picture on the start globe (src/ui/globe/earth.webp).
Purpose: a shaded relief map of the whole Earth, from the same height tiles the game walks on.
Usage: python3 tools/bake_globe.py <z3 tile dir> <out.webp>   (tiles <x>_<y>.webp, 8 x 8, terrarium)
Invariants: equirectangular, 180 W at the left, 90 N at the top; sea is bluer than it is red
  (globeMath.ts isSea reads that), land never is.
How to change safely: keep land and sea colours apart when changing the palette."""
import sys
import numpy as np
from PIL import Image

W, H, N = 4096, 2048, 8 * 512
SEA, SEA_ICE = (24, 62, 98), (170, 196, 214)
LAND = [(-500, (62, 92, 50)), (0, (70, 104, 54)), (300, (98, 122, 66)), (900, (140, 134, 88)),
        (2000, (142, 116, 86)), (3500, (150, 136, 122)), (5000, (226, 228, 226)), (9000, (250, 250, 250))]


def heights(folder: str) -> np.ndarray:
    out = np.zeros((N, N), np.float32)
    for x in range(8):
        for y in range(8):
            try:
                t = np.asarray(Image.open(f"{folder}/{x}_{y}.webp").convert("RGB"), np.float32)
            except OSError:
                continue  # open sea has no tile
            out[y * 512:y * 512 + 512, x * 512:x * 512 + 512] = t[..., 0] * 256 + t[..., 1] + t[..., 2] / 256 - 32768
    return out


def main() -> None:
    m = heights(sys.argv[1])
    lat = np.radians(90 - (np.arange(H) + 0.5) * 180 / H)
    y = (0.5 - np.arcsinh(np.tan(lat)) / (2 * np.pi)) * N
    rows = np.clip(y, 0, N - 1).astype(int)
    h = m[rows][:, (np.arange(W) + 0.5).astype(int)]
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / np.maximum(0.25, np.cos(lat))[:, None]
    gy = np.gradient(h, axis=0) * 2
    shade = np.clip(1 + (gx + gy) / 2600, 0.55, 1.4)[..., None]
    tone = h + np.clip(np.abs(np.degrees(lat)) - 58, 0, 30)[:, None] * 130  # the snow line falls towards the poles
    steps = [s for s, _ in LAND]
    land = np.stack([np.interp(tone, steps, [c[k] for _, c in LAND]) for k in range(3)], -1) * shade
    ice = np.clip((np.abs(np.degrees(lat)) - 74) / 10, 0, 1)[:, None, None]
    sea = np.array(SEA) * (1 - ice) + np.array(SEA_ICE) * ice
    south = (np.degrees(lat) < -84)[:, None, None]  # past the last tile: Antarctica
    dry = (np.abs(h) > 0.5)[..., None]
    img = np.where(south, (244, 244, 242), np.where(dry, land, sea))
    Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(sys.argv[2], quality=82, method=6)


main()
