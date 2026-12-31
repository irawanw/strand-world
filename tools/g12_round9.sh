#!/usr/bin/env bash
# g12_round9.sh - FIX 1 and FIX 3 in one sequential pass (planner 01:47).
# Bundle discipline: rf.sh build, gate before and after EVERY run, golden always
# with --noBuild --remoteDist, nothing in parallel. The head measured is the one the
# plate SHOWS: the biggest gold blob of the 0.6 m plate is solved back into world
# space (three.js YXZ, fov 70 vertical) and the 5.0 / 6.5 m cams are placed on it,
# yaw = atan2(-dx,-dz), pitch = -atan((eyeY-headY)/horiz), so the same head is
# centred just inside (radiusM 5.6) and just outside the near band.
set -eu
cd /home/user/voxel_3js/strand
HOST=user@gpu-box.local
RF=/home/user/strand-bench-rf
OUT=bench/review/plates3
mkdir -p $OUT
gate() {
  local n; n=$(ssh -o ConnectTimeout=8 $HOST "grep -c bodyGold $RF/dist/assets/index-*.js" || echo 0)
  echo "bundle: $(ssh -o ConnectTimeout=8 $HOST "ls -la $RF/dist/assets/index-*.js" | tail -1) bodyGold=$n"
  [ "$n" -gt 0 ] || { echo "ABORT: stale bundle"; exit 1; }
}
run() { # tag camstring
  printf '[{ "name": "dan_%s", "cam": "%s" }]\n' "$1" "$2" > "$OUT/cam_$1.json"
  nice -n 10 node tools/golden.mjs --label g12r9 --cams "$OUT/cam_$1.json" --noBuild --remoteDist 2>&1 | grep -E "ok \{|Error" | head -1
  gate
  cp "bench/golden/g12r9/dan_$1.png" "$OUT/$1.png" && echo "saved $1" || echo "MISSING $1"
}
echo "== build =="; nice -n 10 bash tools/rf.sh build 2>&1 | tail -1
echo "== gate =="; gate
echo "== a06 (grade fixed) =="; run a06 "-1933.66,-3986.27,45.59,1.0409,-0.0000,8.40"
python3 - "$OUT" <<'PY'
import sys, json
sys.path.insert(0, 'tools')
from g12_blobs import blobs, world_of
cam = (-1933.66, -3986.27, 45.59, 1.0409, 0.0)
bl, W, H = blobs(f'{sys.argv[1]}/a06.png')
assert bl, 'no blob on the fixed a06 plate'
b = bl[0]
hx, hz, hy, t = world_of(b, cam)
print('biggest blob n', b['n'], 'w', b['w'], 'at px', round(b['cx']), round(b['cy']), '-> head', f'{hx:.2f},{hy:.2f},{hz:.2f}', 'dist', f'{t:.2f}')
cams = []
for tag, d in (('e50', 5.0), ('f65', 6.5)):
    ux, uz = (-1933.66 - hx), (-3986.27 - hz)
    L = (ux * ux + uz * uz) ** 0.5 or 1.0
    ux, uz = ux / L, uz / L
    ex, ez, ey = hx + ux * d, hz + uz * d, hy
    dx, dz = hx - ex, hz - ez
    import math
    yaw = math.atan2(-dx, -dz)
    pitch = -math.atan((ey - hy) / max((dx * dx + dz * dz) ** 0.5, 1e-3))
    cams.append([tag, f'{ex:.2f},{ez:.2f},{ey:.2f},{yaw:.4f},{pitch:.4f},8.40'])
    print(tag, cams[-1][1])
json.dump(cams, open(f'{sys.argv[1]}/handover.json', 'w'))
PY
mapfile -t HO < <(python3 -c "import json;[print(t+'|'+c) for t,c in __import__('json').load(open('$OUT/handover.json'))]")
for e in "${HO[@]}"; do t=${e%%|*}; c=${e#*|}; echo "== $t =="; run "$t" "$c"; done
echo "== blobs =="
nice -n 10 python3 tools/g12_blobs.py $OUT/a06.png $OUT/e50.png $OUT/f65.png
nice -n 10 python3 - "$OUT" <<'PY'
import sys
from PIL import Image, ImageDraw
O = sys.argv[1] + '/'
T = (640, 360)
cells = [('ref photo dan_low3', 'bench/review/ref/dan_low3.png'),
         ('a 0.6 m FIXED grade', O + 'a06.png'),
         ('e 5.0 m INSIDE band', O + 'e50.png'), ('f 6.5 m OUTSIDE band', O + 'f65.png')]
sh = Image.new('RGB', (T[0] * 2, T[1] * 2), (22, 22, 22)); d = ImageDraw.Draw(sh)
for i, (lab, p) in enumerate(cells):
    x, y = (i % 2) * T[0], (i // 2) * T[1]
    im = Image.open(p).convert('RGB')
    if im.size != (960, 540):
        im = im.crop((im.width // 2 - 480, im.height // 2 - 270, im.width // 2 + 480, im.height // 2 + 270))
    if p.endswith('dan_low3.png'):
        im = im.crop((im.width // 2 - 240, im.height // 2 - 135, im.width // 2 + 240, im.height // 2 + 135))
    sh.paste(im.resize(T), (x, y)); d.text((x + 8, y + T[1] - 18), lab, fill=(255, 255, 255))
sh.save('bench/review/dand_round9_vs_ref.png'); print('sheet bench/review/dand_round9_vs_ref.png')
PY
date +%H:%M
