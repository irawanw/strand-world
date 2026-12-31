#!/usr/bin/env python3
"""rl213_gates.py - every RL2.13b gate in one print.

Usage: python3 tools/rl213_gates.py <live_label> <real_label> [<c1_label> <c1_pre_label>]
Reads bench/golden/<label>/u3crisp.png (and c1.png for the near-box gate) and prints:
  HF (tools/hf_box.py instrument) over the brief's box 200,300,1700,780 and the ratio;
  the floor percentiles of the near-mid sward crop 400,560..1200,780 (the crop the
  planner reviewed), live vs real, with the ratio against live's floor;
  the c1 near sward box (y 400-810) p50 before/after;
  the live gate: share of pixels changed >2 vs the pre-fix live plate.
"""
import sys
import numpy as np
from PIL import Image

BOX = (200, 300, 1700, 780)
CROP = (400, 560, 1200, 780)


def plate(label, cam='u3crisp'):
    return np.asarray(Image.open(f'bench/golden/{label}/{cam}.png'), dtype=np.float64)


def grey(a, box):
    g = a[:, :, :3] @ np.array([0.299, 0.587, 0.114])
    return g[box[1]:box[3], box[0]:box[2]]


def hf(g):
    lap = np.abs(4 * g[1:-1, 1:-1] - g[:-2, 1:-1] - g[2:, 1:-1] - g[1:-1, :-2] - g[1:-1, 2:])
    return lap.mean(), g.mean(), lap.mean() / g.mean()


def main():
    live_l, real_l = sys.argv[1], sys.argv[2]
    live, real = plate(live_l), plate(real_l)
    for name, a in (('live', live), ('real', real)):
        lap, mean, r = hf(grey(a, BOX))
        print(f'{name:5s} HF lap {lap:6.2f} mean {mean:6.2f} ratio {r:.4f}')
    rl = hf(grey(live, BOX))[2]
    rr = hf(grey(real, BOX))[2]
    print(f'HF ratio real/live {rr / rl:.3f}   gate <= 1.15 '
          f'{"PASS" if rr / rl <= 1.15 else "FAIL"}')
    fl = grey(live, CROP)
    fr = grey(real, CROP)
    print(f'floor crop {CROP}: live p2/p10/p25/p50 '
          f'{[round(np.percentile(fl, p), 1) for p in (2, 10, 25, 50)]}')
    print(f'                 real p2/p10/p25/p50 '
          f'{[round(np.percentile(fr, p), 1) for p in (2, 10, 25, 50)]}')
    ratio = np.percentile(fr, 10) / np.percentile(fl, 10)
    print(f'floor p10 real/live {ratio:.3f}  gate ~0.85-1.15 '
          f'{"PASS" if 0.85 <= ratio <= 1.15 else "FAIL"}')
    # The gap COLOUR: the planner reads real's gap as near-black BROWN and live's as mid
    # green, so the darkest quartile of the crop is measured as G/R, not just as luma.
    for name, a in (('live', live), ('real', real)):
        c = a[CROP[1]:CROP[3], CROP[0]:CROP[2], :3]
        g = c @ np.array([0.299, 0.587, 0.114])
        m = g <= np.percentile(g, 25)
        r, gg, b = c[m, 0].mean(), c[m, 1].mean(), c[m, 2].mean()
        print(f'gap quartile {name}: RGB {r:.1f}/{gg:.1f}/{b:.1f} G/R {gg / max(r, 1e-6):.3f}')
    print(f'box mean real {hf(grey(real, BOX))[1]:.2f} (pre-RL2.13 45.42, '
          f'{100 * (hf(grey(real, BOX))[1] / 45.42 - 1):+.1f} %)')
    if len(sys.argv) > 4:
        for label, tag in ((sys.argv[3], 'after '), (sys.argv[4], 'before')):
            n = grey(plate(label, 'c1'), (0, 400, 1920, 810))
            print(f'c1 near sward y400-810 {tag} p50 {np.median(n):.1f} '
                  f'mean {n.mean():.2f} p98 {np.percentile(n, 98):.1f}')
    if len(sys.argv) > 5:
        pre = plate(sys.argv[5])
        d = np.abs(live[:, :, :3] - pre[:, :, :3]).max(axis=2)
        print(f'live gate: {100 * (d > 2).mean():.4f} % changed >2, max {d.max():.0f} '
              f'{"PASS" if d.max() <= 2 else "FAIL"}')


main()
