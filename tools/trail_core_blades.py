# trail_core_blades.py - blades standing ON the trodden core, counted in px (planner 11-09 16:24, F3n).
#
# F3n widens the sward kill ramp so the stubble reaches the painted edge, and the rule that
# guards it is "NO blades on the core". The core is the WARM painted dirt in the normal lab c1
# frame (the same mask tools/trail_overlay.py draws RED); a blade is a pixel of the ALLFRAG
# colour rgb(25, 76, 25) +/- 4 in the frame shot with &gk=ALLFRAG at the same pose.
# The mask is eroded by 2 px so a blade leaning over the edge from outside is not counted.
#
# Usage: python3 tools/trail_core_blades.py <normal.png> <allfrag.png> [box]
# Prints the count and the core area. Read-only on the shots; it changes no look.
import sys
from PIL import Image

BOX = (700, 380, 1100, 770)


def warm(p):
    return p[0] > 120 and p[0] - p[2] > 55 and p[1] < p[0]


def blade(p):
    return abs(p[0] - 25) <= 4 and abs(p[1] - 76) <= 4 and abs(p[2] - 25) <= 4


def mask(im, pred, box):
    x0, y0, x1, y1 = box
    w, _ = im.size
    q = list(im.get_flattened_data())
    return [[pred(q[y * w + x]) for x in range(x0, x1)] for y in range(y0, y1)]


def erode(m):
    h, w = len(m), len(m[0])
    return [[all(m[y + dy][x + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1))
             for x in range(1, w - 1)] for y in range(1, h - 1)]


def main():
    box = BOX if len(sys.argv) < 4 else tuple(int(v) for v in sys.argv[3].split(','))
    core = erode(mask(Image.open(sys.argv[1]).convert('RGB'), warm, box))
    bl = mask(Image.open(sys.argv[2]).convert('RGB'), blade, box)[1:-1]
    n = sum(1 for row_c, row_b in zip(core, bl) for c, b in zip(row_c, row_b) if c and b)
    area = sum(1 for row in core for c in row if c)
    print(f'core blades {n} px  core area {area} px  share {n / max(area, 1):.4f}')


main()
