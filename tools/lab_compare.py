#!/usr/bin/env python3
"""lab_compare.py - put a flower-lab plate beside a crop of a reference photo and
print the sampled sRGB of the parts the planner named.

Purpose: the G10 review loop compares OUR head with a real meadow photo at the
same size, and quotes the petal / disc colour of both, so a colour argument is
about numbers and not about eyes. It writes one PNG (shot | crop) with a marker
on every sampled point, and prints `name  #RRGGBB  (r,g,b)` per sample.
Inputs: --shot <png> --ref <jpg|png> --out <png>, --refbox x,y,w,h (pixels in the
  reference image), --shot-sample name=x,y and --ref-sample name=x,y (pixel
  centres; a 3x3 box is averaged, and the marker is drawn 5x5 for visibility).
Output: the pair PNG (both halves scaled to the shot height) and stdout lines.
Invariants: samples are read from the ORIGINAL images, never from the resized
  pair, so a scale change cannot move a sample; nothing is colour-managed - the
  PNG/JPEG bytes are read as they are (sRGB-encoded, post tone-map).
How to change safely: keep the sample-on-original rule; the pair image is only
  for the human eye.
Run: python3 tools/lab_compare.py --shot bench/golden/g10m1/lab_daisy.png \\
       --ref reference/fab_mountain_meadow_06.jpg --out bench/golden/g10m1/lab_daisy_pair.png \\
       --refbox 900,700,500,500 --shot-sample petal=520,360 --shot-sample disc=640,400 \\
       --ref-sample petal=1100,880 --ref-sample disc=1180,900
"""
import argparse
import sys

from PIL import Image, ImageDraw


def sample(img, xy):
    """Average a 3x3 box at (x, y) in the ORIGINAL image; return (r, g, b) 0-255."""
    x, y = int(xy[0]), int(xy[1])
    px = img.load()
    w, h = img.size
    tot = [0, 0, 0]
    n = 0
    for dx in range(-1, 2):
        for dy in range(-1, 2):
            xx, yy = min(max(x + dx, 0), w - 1), min(max(y + dy, 0), h - 1)
            p = px[xx, yy][:3]
            for i in range(3):
                tot[i] += p[i]
            n += 1
    return tuple(round(t / n) for t in tot)


def mark(img, xy, colour):
    d = ImageDraw.Draw(img)
    x, y = int(xy[0]), int(xy[1])
    d.rectangle([x - 3, y - 3, x + 3, y + 3], outline=colour, width=1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shot', required=True)
    ap.add_argument('--ref', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--refbox', required=True)
    ap.add_argument('--shot-sample', action='append', default=[])
    ap.add_argument('--ref-sample', action='append', default=[])
    a = ap.parse_args()

    def pairs(rows):
        out = []
        for r in rows:
            name, xy = r.split('=', 1)
            out.append((name, [float(v) for v in xy.split(',')]))
        return out

    shot = Image.open(a.shot).convert('RGB')
    ref_full = Image.open(a.ref).convert('RGB')
    x, y, w, h = [int(v) for v in a.refbox.split(',')]
    ref = ref_full.crop((x, y, x + w, y + h))

    shot_pts = pairs(a.shot_sample)
    ref_pts = pairs(a.ref_sample)
    print('SHOT (sampled on the original plate, 3x3 average):')
    for name, pt in shot_pts:
        r, g, b = sample(shot, pt)
        print(f'  {name:<12} #{r:02X}{g:02X}{b:02X}  ({r},{g},{b})  at {pt}')
    print('REFERENCE (sampled inside the crop box, 3x3 average):')
    for name, pt in ref_pts:
        r, g, b = sample(ref_full, pt)
        print(f'  {name:<12} #{r:02X}{g:02X}{b:02X}  ({r},{g},{b})  at {pt}')

    # the pair image: both halves at the shot height
    hh = shot.size[1]
    ref_r = ref.resize((max(1, round(ref.size[0] * hh / ref.size[1])), hh))
    gap = 6
    pair = Image.new('RGB', (shot.size[0] + gap + ref_r.size[0], hh), (0, 0, 0))
    pair.paste(shot, (0, 0))
    pair.paste(ref_r, (shot.size[0] + gap, 0))
    d = ImageDraw.Draw(pair)
    d.rectangle([shot.size[0], 0, shot.size[0] + gap - 1, hh - 1], fill=(255, 255, 0))
    for name, pt in shot_pts:
        mark(pair, pt, (255, 0, 255))
    sc = hh / ref.size[1]
    for name, pt in ref_pts:
        mark(pair, (shot.size[0] + gap + (pt[0] - x) * sc, (pt[1] - y) * sc), (0, 255, 255))
    pair.save(a.out)
    print(f'wrote {a.out} ({pair.size[0]}x{pair.size[1]})')
    return 0


if __name__ == '__main__':
    sys.exit(main())
