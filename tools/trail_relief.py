# trail_relief.py - is the RED-BLUE gap a logic disagreement, or knee-high grass in the way?
#
# The F3l/F3m/F3n bar said the painted dirt edge (RED, the warm mask of the normal lab c1
# frame) and the blade-free edge (BLUE, the NOT-blade mask of the &gk=ALLFRAG frame at the
# same pose) must agree within 6 px. Three commits moved the geometry and the mean did not
# budge (27.1 px). This tool separates the two possible causes, which look identical in the
# overlay:
#
#   LOGIC  - the two borders disagree in the GROUND plane. The offset then points across the
#            trail, so it flips sign as you walk along it and it appears on both banks.
#   RELIEF - the blades are 0.506 m tall (the user's knee-high rule, frozen). In an oblique
#            view their TOPS hide the dirt behind them, so the grass mass is drawn FURTHER
#            UP the screen than the dirt it stands in. The offset then has ONE sign, points
#            up-screen, and its size is the blade height projected at this camera.
#
# Method: for every column of a window, find the dirt/grass transition in each mask and take
# the signed vertical offset (BLUE y minus RED y; negative = grass reaches further up-screen).
# A one-signed distribution near height/tan(pitch) is relief. A sign-balanced one is logic.
#
# Usage: python3 tools/trail_relief.py <normal.png> <allfrag.png> [x0,y0,x1,y1] ...
# Read-only on the shots; it changes no look.
import sys
from PIL import Image


def warm(p):
    return p[0] > 120 and p[0] - p[2] > 55 and p[1] < p[0]


def blade(p):
    return abs(p[0] - 25) <= 4 and abs(p[1] - 76) <= 4 and abs(p[2] - 25) <= 4


def masks(normal, allfrag, box):
    x0, y0, x1, y1 = box
    out = []
    for path, pred in ((normal, warm), (allfrag, blade)):
        im = Image.open(path).convert('RGB').crop(box)
        w, _ = im.size
        q = list(im.get_flattened_data())
        out.append([[pred(q[y * w + x]) for x in range(x1 - x0)] for y in range(y1 - y0)])
    return out


def offsets(dirt, grass):
    """Per column, the first row from the top where each mask starts, and their difference."""
    h, w = len(dirt), len(dirt[0])
    res = []
    for x in range(w):
        dr = next((y for y in range(h) if dirt[y][x]), None)
        gr = next((y for y in range(h) if grass[y][x]), None)
        if dr is None or gr is None:
            continue
        res.append(gr - dr)
    return res


def report(name, offs):
    n = len(offs)
    if n == 0:
        print(f'{name}: no column carried both borders')
        return
    mean = sum(offs) / n
    up = sum(1 for o in offs if o < 0)
    s = sorted(offs)
    med = s[n // 2]
    p90 = s[min(n - 1, int(n * 0.9))]
    print(f'{name}: n {n}  mean {mean:+.1f} px  median {med:+d}  p90 {p90:+d}  '
          f'up-screen {100.0 * up / n:.0f} %  -> '
          f'{"RELIEF (one sign, up-screen)" if up / n > 0.8 and mean < -6 else "MIXED / LOGIC"}')


def main():
    a, b = sys.argv[1], sys.argv[2]
    rest = sys.argv[3:]
    windows = [('lobes', (880, 440, 1040, 620)), ('band', (700, 640, 860, 770))]
    if rest:
        windows = [(f'w{i}', tuple(int(v) for v in w.split(','))) for i, w in enumerate(rest)]
    for name, box in windows:
        d, g = masks(a, b, box)
        report(name, offsets(d, g))


main()
