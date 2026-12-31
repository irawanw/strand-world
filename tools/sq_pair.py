#!/usr/bin/env python3
"""sq_pair.py - RL2.11d review pair: one rectangle of two plates, side by side, plus
where inside a second rectangle the pixels actually moved.

Purpose: the RL2.11d gate is "the c1 square 726,139,46,56: lattice gone (crop pair
  before|after full res)" plus a MASK that says where a live change landed. A whole-frame
  diff cannot answer either question (the sky dominates it), so this cuts the one box and
  prints a coarse grid of changed pixels for the region it is given.
Usage: python3 tools/sq_pair.py <before.png> <after.png> <x> <y> <w> <h> <out.jpg>
       [--scale N] [--maskrect x,y,w,h] [--thresh T]
  e.g. python3 tools/sq_pair.py a.png b.png 726 139 46 56 out.jpg --scale 6
Invariants: nearest-neighbour scaling only (the review is about a one-dot-per-pixel
  lattice, so any resampling would erase it); both plates must be the same size; the
  "changed" test is the largest channel delta > thresh (the planner's > 8 rule).
How to change safely: throwaway review tool, no browser, no GPU.
"""
import sys
from PIL import Image


def changed_map(a, b, x0, y0, w, h, thresh):
    """Rows of '1' where a pixel moved by more than `thresh` in any channel."""
    rows = []
    for y in range(y0, y0 + h):
        line = []
        for x in range(x0, x0 + w):
            pa, pb = a.getpixel((x, y)), b.getpixel((x, y))
            line.append('1' if max(abs(pa[i] - pb[i]) for i in range(3)) > thresh else '.')
        rows.append(''.join(line))
    return rows


def main():
    before, after, xs, ys, ws, hs, out = sys.argv[1:8]
    x, y, w, h = map(int, (xs, ys, ws, hs))
    scale, maskrect, thresh = 6, None, 8
    rest = sys.argv[8:]
    i = 0
    while i < len(rest):
        if rest[i] == '--scale':
            scale = int(rest[i + 1]); i += 2
        elif rest[i] == '--maskrect':
            maskrect = tuple(int(v) for v in rest[i + 1].split(',')); i += 2
        elif rest[i] == '--thresh':
            thresh = int(rest[i + 1]); i += 2
        else:
            i += 1
    a, b = Image.open(before).convert('RGB'), Image.open(after).convert('RGB')
    if a.size != b.size:
        sys.exit(f'SIZE DIFF {a.size} {b.size}')
    ca, cb = a.crop((x, y, x + w, y + h)), b.crop((x, y, x + w, y + h))
    pair = Image.new('RGB', (w * 2 * scale + 8 * scale, h * scale), (255, 255, 255))
    pair.paste(ca.resize((w * scale, h * scale), Image.NEAREST), (0, 0))
    pair.paste(cb.resize((w * scale, h * scale), Image.NEAREST), (w * scale + 8 * scale, 0))
    pair.save(out, quality=92)
    rows = changed_map(a, b, x, y, w, h, thresh)
    n = sum(r.count('1') for r in rows)
    print(f'pair -> {out} ({w}x{h} at {x},{y}, x{scale}); changed>{thresh}: {n}/{w * h} '
          f'({100.0 * n / (w * h):.2f} %)')
    if maskrect:
        mx, my, mw, mh = maskrect
        rows = changed_map(a, b, mx, my, mw, mh, thresh)
        n = sum(r.count('1') for r in rows)
        # print a grid downsampled to <= 60 columns so a band is visible
        step = max(1, mw // 60)
        print(f'mask {maskrect}: changed>{thresh}: {n}/{mw * mh} ({100.0 * n / (mw * mh):.2f} %)')
        for r in range(0, mh, max(1, mh // 24)):
            print(f'  y={my + r:4d} ' + ''.join(
                '#' if rows[r][c:c + step].count('1') else '.' for c in range(0, mw, step)))


main()
