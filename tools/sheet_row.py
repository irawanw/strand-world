#!/usr/bin/env python3
"""sheet_row.py - the same review format as sheet_pair.py, for N frames.

The user picks between VARIANTS (P2a asked for three on one sheet), which is one
more frame than a before|after pair. Everything else is the sheet_pair rule and it
is not negotiable: every frame at FULL size, side by side, each labelled on a 30 px
bar, no scaling, no crops, no rows - a reviewer opens one file and compares at 1:1.

Usage:
  python3 tools/sheet_row.py --out bench/review/P2a_variants_c1.png \
      bench/golden/p2a_v05/c1.png="A - 1 cm" bench/golden/p2a_v1/c1.png="B - 2 cm" ...

Inputs: `PATH=LABEL` arguments, at least two. Outputs: one PNG, width = sum(w) +
GAP*(n+1), height = max(h) + BAR.
Invariants: never resizes; a shorter frame is padded on the dark bar so every frame
keeps its pixel scale. How to change safely: keep the 1:1 rule - the whole point is
that nothing is shrunk.
"""
import argparse
import sys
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
    ap.add_argument('frames', nargs='+', help='PATH=LABEL, at least two')
    a = ap.parse_args()
    parts = []
    for spec in a.frames:
        path, _, text = spec.partition('=')  # the FIRST '=': labels may carry one
        if not path:
            print(f'not PATH=LABEL: {spec}', file=sys.stderr)
            sys.exit(2)
        parts.append(labelled(path, text))
    h = max(p.height for p in parts)
    w = sum(p.width for p in parts) + GAP * (len(parts) + 1)
    out = Image.new('RGB', (w, h), (12, 12, 12))
    x = GAP
    for p in parts:
        out.paste(p, (x, GAP))
        x += p.width + GAP
    out.save(a.out)
    print(f'wrote {a.out} {out.width}x{out.height} ({len(parts)} frames)')


main()
