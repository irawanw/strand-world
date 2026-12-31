#!/usr/bin/env python3
"""oak_base_crop.py - put the TRUNK BASE of two oak-lab `full` plates side by side.

Why: the L5 root flare is a ~1 m feature at the foot of a 12.9 m tree. In a 1600x900
`full` frame the whole flare is about 60 px, and "is the buttress reading?" cannot be
answered from the full plate - the planner compared `l6_full` (no flare) against
`l5c_full` and they looked identical, which was true at that scale and also true of a
flare that HAD moved 2x the radius. This crops the same box out of both plates, scales it
up, and writes one image, so the comparison is made at the scale the feature lives at.

Usage: tools/oak_base_crop.py <tagA> <tagB> [outName]
  reads  /var/www/strand/review/oak1/<tag>_full.png  (the shot dir, served read-only)
  writes /var/www/strand/review/oak1/base_<tagA>_vs_<tagB>.png

The box is the one tools/oak_luma.py measures the trunk in (x720-864, y648-828), widened
to take the ground line and both sides of the flare. Change it here if the `full` camera
in src/lab/tree/treeLabViews.ts moves.
"""
import sys
from PIL import Image, ImageDraw

DIR = '/var/www/strand/review/oak1'
BOX = (600, 590, 1000, 900)   # the trunk foot + the ground line around it
SCALE = 2                      # 400x310 -> 800x620 per plate


def plate(tag: str) -> Image.Image:
    im = Image.open(f'{DIR}/{tag}_full.png').convert('RGB').crop(BOX)
    return im.resize((im.width * SCALE, im.height * SCALE), Image.NEAREST)


def main() -> int:
    a, b = sys.argv[1], sys.argv[2]
    out = sys.argv[3] if len(sys.argv) > 3 else f'base_{a}_vs_{b}.png'
    pa, pb = plate(a), plate(b)
    gap, bar = 16, 34
    canvas = Image.new('RGB', (pa.width * 2 + gap, pa.height + bar), (12, 12, 12))
    canvas.paste(pa, (0, bar))
    canvas.paste(pb, (pa.width + gap, bar))
    d = ImageDraw.Draw(canvas)
    d.text((6, 10), f'{a} (left)  vs  {b} (right)   trunk base, {SCALE}x', fill=(235, 235, 235))
    canvas.save(f'{DIR}/{out}')
    print(f'{DIR}/{out}  {canvas.width}x{canvas.height}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
