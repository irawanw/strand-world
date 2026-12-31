# trail_overlay.py - one frame, three trail borders, drawn apart (planner 11-09 15:41).
#
# The strip is drawn by THREE shapes that were never tied together:
#   RED    the dirt the TRAIL SHADER paints  -> shaders/lib/trail.glsl trailGroundColour
#          (the bay-armed `core`/`centre` of trailFrameAt; measured as the warm dirt in the
#          normal lab frame, because no debug view shows the trail core - dbg=36 is light
#          transfer, not the core, so the warm mask stands in for it and says so).
#   YELLOW the dirt the GROUND RULES / SPLAT row pick -> shaders/lib/splat.glsl trailScoreBoost
#          and config/habitat/groundRules.ts trailInfluenceAt (no bay): dbg=1 winner view,
#          where the `dirt` material is flat (0.95, 0.90, 0.20).
#   BLUE   the edge of the BLADE-FREE region -> shaders/lib/trail.glsl trailBladeMul (GPU kill)
#          and world/habitat/trail.ts trailInfluence/trailKillMul (CPU scatter), shot with
#          &gk=ALLFRAG so every blade is solid rgb(25, 76, 25) and its absence is measurable.
#
# Usage: python3 tools/trail_overlay.py <normal.png> <dbg1.png> <allfrag.png> <out.png>
# Prints the pixel distance between the lines in two windows: the lobes (right bank) and the
# grey band (left bank, bottom). Read-only on the shots; it changes no look.
import sys
from collections import deque
from PIL import Image

CROP = (700, 380, 1100, 770)
LOBE = (880, 440, 1040, 620)   # right bank: the dark scalloped fingers
BAND = (700, 640, 860, 770)    # left bank, bottom: the ruler-straight grey band


def px(im):
    return list(im.get_flattened_data())


def warm(p):
    return p[0] > 120 and p[0] - p[2] > 55 and p[1] < p[0]


def dirt_yellow(p):
    # debugLayerColour(2) = (0.95, 0.90, 0.20) * 255, tolerant to the tonemap.
    return p[0] > 190 and p[1] > 170 and p[2] < 150 and p[0] - p[2] > 60 and abs(p[0] - p[1]) < 60


def blade(p):
    return abs(p[0] - 25) <= 4 and abs(p[1] - 76) <= 4 and abs(p[2] - 25) <= 4


def mask(im, pred, invert=False):
    w, h = im.size
    q = px(im)
    m = [[False] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            m[y][x] = pred(q[y * w + x]) != invert
    return m


def edge(m, w, h):
    out = [[False] * w for _ in range(h)]
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            if not m[y][x]:
                continue
            if not (m[y][x - 1] and m[y][x + 1] and m[y - 1][x] and m[y + 1][x]):
                out[y][x] = True
    return out


def dist(m, w, h, cap=400):
    """BFS distance in px to the nearest True cell of m (255 where unreachable)."""
    d = [[255] * w for _ in range(h)]
    dq = deque()
    for y in range(h):
        for x in range(w):
            if m[y][x]:
                d[y][x] = 0
                dq.append((y, x))
    while dq:
        y, x = dq.popleft()
        v = d[y][x]
        if v >= cap:
            continue
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < h and 0 <= nx < w and d[ny][nx] > v + 1:
                d[ny][nx] = v + 1
                dq.append((ny, nx))
    return d


def paint(im, lines):
    """lines: list of (edge mask, (r,g,b)); drawn 2 px thick so all three stay readable."""
    w, h = im.size
    out = im.copy()
    for m, col in lines:
        for y in range(CROP[1] - 2, min(h, CROP[3] + 2)):
            for x in range(CROP[0] - 2, min(w, CROP[2] + 2)):
                if m[y][x] or (x + 1 < w and m[y][x + 1]) or (y + 1 < h and m[y + 1][x]):
                    out.putpixel((x, y), col)
    return out


def gap(a, b, box, w):
    """mean |distance to line a - distance to line b| inside box, over pixels near either."""
    x0, y0, x1, y1 = box
    s = n = 0
    worst = 0
    for y in range(y0, y1):
        for x in range(x0, x1):
            da, db = a[y][x], b[y][x]
            if da >= 255 or db >= 255:
                continue
            v = abs(da - db)
            s += v
            worst = max(worst, v)
            n += 1
    return (round(s / n, 1) if n else -1, worst, n)


def main():
    normal, dbg1, gk, out = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
    im = Image.open(normal).convert('RGB')
    w, h = im.size
    red = edge(mask(im, warm), w, h)
    yel = edge(mask(Image.open(dbg1).convert('RGB'), dirt_yellow), w, h)
    free = edge(mask(Image.open(gk).convert('RGB'), blade, invert=True), w, h)
    sheet = paint(im, [(red, (255, 0, 0)), (yel, (255, 255, 0)), (free, (0, 90, 255))])
    sheet.save(out)
    box = CROP
    im3 = sheet.crop(box)
    im3.resize((im3.width * 3, im3.height * 3), Image.NEAREST).save(out.replace('.png', '_3x.png'))
    dR, dY, dB = dist(red, w, h, 120), dist(yel, w, h, 120), dist(free, w, h, 120)
    for name, box2 in (('lobes  ', LOBE), ('band   ', BAND)):
        print(f'{name} RED-YELLOW {gap(dR, dY, box2, w)}  RED-BLUE {gap(dR, dB, box2, w)}  '
              f'YELLOW-BLUE {gap(dY, dB, box2, w)}   (mean px, worst px, n)')


main()
