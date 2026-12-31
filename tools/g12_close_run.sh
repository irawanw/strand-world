#!/usr/bin/env bash
# g12_close_run.sh - the close dandelion plates on a bundle we PROVE is fresh.
# Round 8d (planner 01:37): tools/golden.mjs:101 ships local dist/ with --delete
# on ANY run without --remoteDist, and --noBuild does not stop it - that is how a
# fresh 01:27 build got replaced by the 18:17 bundle mid-script. So:
#   1) tools/rf.sh build (src rsynced + built on the box)
#   2) gate: grep -c bodyGold on the box's dist/assets/index-*.js must be > 0
#   3) probe: tools/lab_probe.mjs --remoteDist (it used to shipDist and re-stale
#      the box) reads the GAME's own answer - info().forb.nearest[] - for the
#      nearest dandelion near lab_spot's flattest forb-dense ground
#   4) one golden --noBuild --remoteDist run per cam, gate RE-RUN after every
#      plate, abort if it drops to 0; plate copied into bench/review/plates2/ in
#      the same call (golden rm's bench/golden/<label>).
# Nothing runs in parallel on the box. Yaw from three.js YXZ forward
# (-sin yaw, -cos yaw) -> yaw = atan2(-dx, -dz), pitch = -atan((eyeY-headY)/horiz).
set -eu
cd /home/user/voxel_3js/strand
HOST=user@gpu-box.local
RF=/home/user/strand-bench-rf
OUT=bench/review/plates2
mkdir -p $OUT
gate() {
  local n
  n=$(ssh -o ConnectTimeout=8 $HOST "grep -c bodyGold $RF/dist/assets/index-*.js" || echo 0)
  ssh -o ConnectTimeout=8 $HOST "ls -la $RF/dist/assets/index-*.js" | tail -1
  echo "bodyGold=$n"
  [ "$n" -gt 0 ] || { echo "ABORT: stale bundle on the box"; exit 1; }
}
echo "== 1) build on the box =="; nice -n 10 bash tools/rf.sh build 2>&1 | tail -2
echo "== 2) gate =="; gate
echo "== 3) probe: where is the nearest real dandelion =="
nice -n 10 node tools/lab_probe.mjs --noBuild --remoteDist --query '&seed=7' \
  --cams '[{"name":"dense","cam":"-1931.5,-3985.0,46.58,0.0,-0.20,8.40"}]' 2>&1 | tee $OUT/probe.txt | tail -3
gate
python3 - <<'PY'
import re, json, math
t = open('bench/review/plates2/probe.txt').read()
m = re.search(r'"sp":\s*0,\s*"x":\s*(-?[\d.]+),\s*"y":\s*(-?[\d.]+),\s*"z":\s*(-?[\d.]+),\s*"d":\s*([\d.]+)', t)
if not m:
    m = re.search(r'sp0 \((-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\) ([\d.]+)m', t)
assert m, 'no sp0 nearest in the probe output'
px, py, pz, d = (float(m.group(i)) for i in (1, 2, 3, 4))
ground = py
headY = ground + 0.55   # FORBS_V1.species.dandelion.stemHeightM lerp 0.5
ex0, ez0 = -1931.5, -3985.0
ux, uz = ex0 - px, ez0 - pz
L = math.hypot(ux, uz); ux, uz = ux / L, uz / L
cams = []
for tag, dist in (('a06', 0.6), ('b15', 1.5), ('c45', 4.5), ('d70', 7.0)):
    ex, ez = px + ux * dist, pz + uz * dist
    ey = headY if dist < 2.0 else ground + 1.7
    dx, dz = px - ex, pz - ez
    yaw = math.atan2(-dx, -dz)
    pitch = -math.atan((ey - headY) / max(math.hypot(dx, dz), 1e-3))
    cams.append({'name': f'dan_{tag}', 'cam': f'{ex:.2f},{ez:.2f},{ey:.2f},{yaw:.4f},{pitch:.4f},8.40'})
    print(tag, cams[-1]['cam'])
json.dump(cams, open('bench/review/plates2/cams.json', 'w'), indent=1)
print('plant', px, py, pz, 'nearest', d, 'headY', headY, 'eye from', f'{ex0},{ez0}')
PY
echo "== 4) one run per cam, gate after each =="
for c in a06 b15 c45 d70; do
  python3 -c "import json;d=[x for x in json.load(open('$OUT/cams.json')) if x['name']=='dan_$c'];json.dump(d,open('$OUT/cam_$c.json','w'))"
  nice -n 10 node tools/golden.mjs --label g12d --cams "$OUT/cam_$c.json" --noBuild --remoteDist 2>&1 | grep -E "ok \{|Error" | head -2
  gate
  cp "bench/golden/g12d/dan_$c.png" "$OUT/$c.png" && echo "saved $OUT/$c.png" || echo "MISSING $c"
done
date +%H:%M
