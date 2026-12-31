# trail_border_gap.py - the gap between the painted dirt border and the grass edge, ACROSS the strip.
#
# Why this exists (planner 16:24, F3n follow-up): the RED-BLUE bar (<= 6 px) was measured on
# the oblique c1 camera, where the trail runs ACROSS the frame and the grass is 0.506 m tall
# (the user's knee-high rule, frozen). tools/trail_relief.py showed that gap is ONE-SIGNED and
# points up-screen (mean -68 px at the lobes, -86 px at the grey band, 100 % of columns), which
# is what blade TOPS hiding the dirt behind them looks like - h / tan(16 deg pitch) is 1.8 m of
# ground, ~90 px here. A logic disagreement would be sign-balanced and appear on both banks.
#
# This tool measures the same two borders in a cam that looks DOWN the barrel of the trail
# (pitch ~ -1.15), where the projection of blade height onto the ground is only h / tan(66 deg)
# = 0.23 m, and the strip runs vertically, so the borders are measured per ROW, across the
# trail: for every row, the outermost painted-dirt pixel and the nearest blade pixel outside it,
# per bank. That is the ground-plane disagreement the bar was meant to catch.
#
# Usage: python3 tools/trail_border_gap.py <normal.png> <allfrag.png> [x0,y0,x1,y1]
# Read-only on the shots; it changes no look.
import sys
from PIL import Image

BOX = (820, 40, 1250, 380)  # the vertical strip above the foreground bush at c1top


def warm(p):
    return p[0] > 120 and p[0] - p[2] > 55 and p[1] < p[0]


def blade(p):
    return abs(p[0] - 25) <= 4 and abs(p[1] - 76) <= 4 and abs(p[2] - 25) <= 4


def rows(path, pred, box):
    x0, y0, x1, y1 = box
    im = Image.open(path).convert('RGB').crop(box)
    w, _ = im.size
    q = list(im.get_flattened_data())
    return [[pred(q[y * w + x]) for x in range(w)] for y in range(y1 - y0)]


def gaps(dirt, grass):
    """Per row and bank: how far the nearest blade sits from the painted dirt edge, in px."""
    out = []
    for dr, gr in zip(dirt, grass):
        xs = [x for x, v in enumerate(dr) if v]
        if len(xs) < 4:
            continue
        lo, hi = xs[0], xs[-1]
        for edge, bank in ((hi, 'right'), (lo, 'left')):
            step = 1 if bank == 'right' else -1
            d = 0
            x = edge + step
            while 0 <= x < len(gr) and d < 120:
                if gr[x]:
                    break
                x += step
                d += 1
            if d < 120:
                out.append((bank, d))
    return out


def report(name, res):
    for bank in ('right', 'left'):
        v = sorted(d for b, d in res if b == bank)
        n = len(v)
        if n == 0:
            print(f'{name} {bank}: no row carried both borders')
            continue
        print(f'{name} {bank}: n {n}  mean {sum(v) / n:.1f} px  median {v[n // 2]}  '
              f'p90 {v[min(n - 1, int(n * 0.9))]}  worst {v[-1]}')


def main():
    a, b = sys.argv[1], sys.argv[2]
    box = BOX if len(sys.argv) < 4 else tuple(int(v) for v in sys.argv[3].split(','))
    name = 'c1top' if len(sys.argv) < 5 else sys.argv[4]
    report(name, gaps(rows(a, warm, box), rows(b, blade, box)))


main()
