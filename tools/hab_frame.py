#!/usr/bin/env python3
"""Mean colour of a plate region, and the delta between two plates / a reference.

Used by the H5 review (planner 19:57 item 5): the shrub drifts and rock skirts have
to be reported with a number, not argued about. Prints the mean linear-ish RGB of a
box in each image and the per-channel delta between them.

  tools/hab_frame.py bench/golden/wind5/m2.png bench/golden/wind5b/m2.png \
      --box 0,0.55,1,1 --label m2-lower-half
"""

import argparse
import sys

from PIL import Image


def mean_box(path, box):
    im = Image.open(path).convert('RGB')
    w, h = im.size
    x0, y0, x1, y1 = [int(v * s) for v, s in zip(box, (w, h, w, h))]
    px = im.crop((x0, y0, x1, y1)).tobytes()
    n = len(px) // 3
    return tuple(round(sum(px[c::3]) / n, 2) for c in range(3)), n


def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument('images', nargs='+')
    ap.add_argument('--box', default='0,0.55,1,1')
    ap.add_argument('--label', default='')
    a = ap.parse_args(argv)
    box = tuple(float(v) for v in a.box.split(','))
    means = []
    for p in a.images:
        m, n = mean_box(p, box)
        means.append(m)
        print(f'{p}: mean RGB {m} over {n} px')
    if len(means) >= 2:
        d = tuple(round(b - c, 2) for b, c in zip(means[0], means[1]))
        print(f'{a.label} delta (first minus second): {d}')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
