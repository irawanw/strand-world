#!/usr/bin/env python3
"""sheet_pair.py - the review sheet format the user asked for (11:30).

One image per camera: the two frames at FULL size, side by side, left BEFORE
(the live field), right AFTER (the lab now), each labelled. No rows, no crops,
no scaling - a reviewer opens one file per cam and compares at 1:1.

Usage:
  python3 tools/sheet_pair.py --out bench/review/F2q_u1.png \
      --before bench/golden/f2q_live/terrain.png --after bench/golden/f2q_u1/u1.png \
      [--before-label "LIVE (before)"] [--after-label "LAB now (after)"]

Inputs: two PNGs. Outputs: one PNG, width = w0 + w1 + GAP, height = max(h).
Invariants: never resizes a frame; if the heights differ the shorter one is
padded on a dark bar so both keep their pixel scale.
How to change safely: keep the 1:1 rule - the whole point is that nothing is
shrunk. Multiple cams = multiple files, one call each.
"""
import argparse
from PIL import Image, ImageDraw

GAP = 6
BAR = 30


def labelled(path: str, text: str) -> Image.Image:
    im = Image.open(path).convert('RGB')
    canvas = Image.new('RGB', (im.width, im.height + BAR), (12, 12, 12))
    canvas.paste(im, (0, BAR))
    d = ImageDraw.Draw(canvas)
    d.rectangle([0, 0, 10 + 7 * len(text), BAR], fill=(0, 0, 0))
    d.text((8, 9), text, fill=(240, 240, 240))
    return canvas


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--before', required=True)
    ap.add_argument('--after', required=True)
    ap.add_argument('--before-label', default='LIVE (before)')
    ap.add_argument('--after-label', default='LAB now (after)')
    a = ap.parse_args()
    left, right = labelled(a.before, a.before_label), labelled(a.after, a.after_label)
    h = max(left.height, right.height)
    out = Image.new('RGB', (left.width + right.width + GAP, h), (12, 12, 12))
    out.paste(left, (0, 0))
    out.paste(right, (left.width + GAP, 0))
    out.save(a.out)
    print(f'wrote {a.out} {out.width}x{out.height}')


main()
