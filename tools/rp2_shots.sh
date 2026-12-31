#!/usr/bin/env bash
# rp2_shots.sh - the RP2 kill-arm sweep (planner P2G_STEP2_BRIEF 05:40 item B):
# the user's cam 2 still shows "many dot very bright light random on the grass,
# hairline grass" under real=1 (RP1 already killed SPEC/SHAPE/TNORMAL/MINPX/
# CARDS/SWARD). One lod_probe boot per arm against the staged dist, the SAME
# cam, then identical 4x crops (tools/rp1_crop.mjs) for the before|after plate.
# Arms: the grass groups RP1 left ON (STRIP, TINT, STANDIN, POM, AIR, REVEAL),
# the speckle candidates (FLOWER, LITTER, COVER, SCATTER, FORB), the highlight
# post passes (BLOOM, POST), the whole grass (GRASS - the ceiling arm), and the
# terrain grass DETAIL terms via ?tk= (MICRO, STREAK, MOSS).
# Output: /var/tmp/strand/rp2-shots/<arm>.jpg + /var/tmp/strand/rp2_<arm>.out
# (raw stays off /home; only the crop pairs go to /var/www/strand/review/rp2/).
set -u
OUT=/var/tmp/strand/rp2-shots
mkdir -p "$OUT" /var/tmp/strand
C2='-1960.2,-4284.9,108.3,3.7300,-0.7575,8.40'
run() { local name=$1; local url=$2; echo "== $name $(date +%H:%M:%S)";
  node tools/lod_probe.mjs --url "$url" --secs 1 --dist --stage . \
    --shotStart "$OUT/$name.jpg" > "/var/tmp/strand/rp2_$name.out" 2>&1 \
    || echo "FAIL $name"; }
run base      "/?seed=7&debug=1&bench=1&real=1&cam=$C2"
for a in STRIP TINT STANDIN POM AIR REVEAL FLOWER LITTER COVER SCATTER FORB BLOOM POST GRASS; do
  run "rk$a" "/?seed=7&debug=1&bench=1&real=1&rk=$a&cam=$C2"
done
for a in MICRO STREAK MOSS; do
  run "tk$a" "/?seed=7&debug=1&bench=1&real=1&tk=$a&cam=$C2"
done
echo "crops $(date +%H:%M:%S)"
for f in "$OUT"/*.jpg; do
  node tools/rp1_crop.mjs --in "$f" --out "${f%.jpg}_crop4.jpg" --crop 480,380,320,180 || echo "FAIL crop $f"
done
echo "done $(date +%H:%M:%S)"
