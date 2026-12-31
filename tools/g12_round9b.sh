#!/usr/bin/env bash
# g12_round9b.sh - the hand-over A/B the planner asked for (01:56): THE SAME CAM,
# the same pixels, default vs &nh=0, so the same plant is near geometry in one arm
# and the far card in the other. e50 aims at the yellow patch inside radiusM 5.6.
# Mask tightened to R-B>=150 so daisy centres drop out. Then one a06 plate with the
# new dandelion-only scape colour. Bundle gate before and after every run.
set -eu
cd /home/user/voxel_3js/strand
HOST=user@gpu-box.local
RF=/home/user/strand-bench-rf
OUT=bench/review/plates4
mkdir -p $OUT
source tools/g12_guard.sh   # disk / gate / cerr, docs/TUNING.md TOOL TRAP 1 and 2
run() { # tag camstring [query]
  local tag=$1 cam=$2 q=${3:-}
  printf '[{ "name": "dan_%s", "cam": "%s" }]\n' "$tag" "$cam" > "$OUT/cam_$tag.json"
  disk
  nice -n 10 node tools/golden.mjs --label g12r9b --cams "$OUT/cam_$tag.json" --noBuild --remoteDist ${q:+--query "$q"} 2>&1 | grep -E "ok \{|Error" | head -1
  cerr g12r9b
  gate
  cp "bench/golden/g12r9b/dan_$tag.png" "$OUT/$tag.png" && echo "saved $tag" || echo "MISSING $tag"
}
disk
echo "== build =="; nice -n 10 bash tools/rf.sh build 2>&1 | tail -1
echo "== gate =="; gate
CAM="-1929.27,-3986.89,45.63,1.7113,-0.0000,8.40"
echo "== e50 default (near geometry) =="; run e50on "$CAM"
echo "== e50 &nh=0 (far card) =="; run e50off "$CAM" '&nh=0'
echo "== a06 with the dandelion scape =="; run a06s "-1933.66,-3986.27,45.59,1.0409,-0.0000,8.40"
echo "== tight-mask blobs (R>=200, R>=1.15G, R-B>=150) =="
nice -n 10 python3 - "$OUT" <<'PY'
import sys
import numpy as np
from PIL import Image
def patch(p, name):
    a = np.asarray(Image.open(p).convert('RGB')).astype(int)
    R, G, B = a[..., 0], a[..., 1], a[..., 2]
    m = (R >= 200) & (R >= 1.15 * G) & (R - B >= 150)
    n = int(m.sum())
    if n == 0:
        print(f'{name}: 0 px'); return None
    px = a[m]
    lum = px @ [0.2126, 0.7152, 0.0722]
    d = px[lum <= np.percentile(lum, 10)]; l = px[lum >= np.percentile(lum, 90)]
    med = np.median(px, axis=0)
    print(f'{name}: px {n:6d} median=({med[0]:.0f},{med[1]:.0f},{med[2]:.0f}) mean=({px[:,0].mean():.0f},{px[:,1].mean():.0f},{px[:,2].mean():.0f}) dark10=({d[:,0].mean():.0f},{d[:,1].mean():.0f},{d[:,2].mean():.0f}) light10=({l[:,0].mean():.0f},{l[:,1].mean():.0f},{l[:,2].mean():.0f})')
    return np.median(px, axis=0)
on = patch(f'{sys.argv[1]}/e50on.png', 'e50 nh ON  (geometry)')
off = patch(f'{sys.argv[1]}/e50off.png', 'e50 nh OFF (card)    ')
patch(f'{sys.argv[1]}/a06s.png', 'a06 new scape        ')
if on is not None and off is not None:
    d = on - off
    print(f'geometry - card = ({d[0]:+.1f},{d[1]:+.1f},{d[2]:+.1f})  8-rule: {"FAIL - card needs a number" if max(abs(d)) > 8 else "pass"}')
PY
nice -n 10 python3 - "$OUT" <<'PY'
import sys
from PIL import Image, ImageDraw
O = sys.argv[1] + '/'
T = (640, 360)
cells = [('ref photo dan_low3', 'bench/review/ref/dan_low3.png'),
         ('a06 new scape', O + 'a06s.png'),
         ('e50 nh ON geometry', O + 'e50on.png'), ('e50 nh=0 card', O + 'e50off.png')]
sh = Image.new('RGB', (T[0] * 2, T[1] * 2), (22, 22, 22)); d = ImageDraw.Draw(sh)
for i, (lab, p) in enumerate(cells):
    x, y = (i % 2) * T[0], (i // 2) * T[1]
    im = Image.open(p).convert('RGB')
    if im.size != (960, 540):
        im = im.crop((im.width // 2 - 480, im.height // 2 - 270, im.width // 2 + 480, im.height // 2 + 270))
    if p.endswith('dan_low3.png'):
        im = im.crop((im.width // 2 - 240, im.height // 2 - 135, im.width // 2 + 240, im.height // 2 + 135))
    sh.paste(im.resize(T), (x, y)); d.text((x + 8, y + T[1] - 18), lab, fill=(255, 255, 255))
sh.save('bench/review/dand_handover_vs_ref.png'); print('sheet bench/review/dand_handover_vs_ref.png')
PY
date +%H:%M
