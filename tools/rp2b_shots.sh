#!/usr/bin/env bash
# rp2b_shots.sh - RP2 part B at the user's TOP-DOWN cam (planner 06:22: dots seen
# from straight above at 127 m, so blades/flowers cannot be the source).
# Purpose: one lod_probe boot per kill arm, the SAME cam, identical 4x crop; the
# arm that removes the dots there gets checked at cam 2 next.
# Arms per the planner's order: BLOOM, POST (post chain), STANDIN + tkMOTT
# (ground stand-in), tkSPEC/MICRO/MOSS/STREAK (terrain detail), SCATTER/LITTER/
# COVER (specks), then GRASS/FLOWER/FORB as ceilings.
# Output: /var/tmp/strand/rp2b-shots/<arm>.jpg (+_crop4.jpg) - raw stays off /home.
set -u
OUT=/var/tmp/strand/rp2b-shots
mkdir -p "$OUT" /var/tmp/strand
TD='-2024.0,-4120.1,127.6,4.0500,-1.3100,8.40'
run() { local name=$1; local url=$2; echo "== $name $(date +%H:%M:%S)";
  node tools/lod_probe.mjs --url "$url" --secs 1 --dist --stage . \
    --shotStart "$OUT/$name.jpg" > "/var/tmp/strand/rp2b_$name.out" 2>&1 \
    || echo "FAIL $name"; }
run base    "/?seed=7&debug=1&bench=1&real=1&cam=$TD"
for a in BLOOM POST STANDIN SCATTER LITTER COVER GRASS FLOWER FORB; do
  run "rk$a" "/?seed=7&debug=1&bench=1&real=1&rk=$a&cam=$TD"
done
for a in MOTT SPEC MICRO MOSS STREAK; do
  run "tk$a" "/?seed=7&debug=1&bench=1&real=1&tk=$a&cam=$TD"
done
for f in "$OUT"/*.jpg; do
  node tools/rp1_crop.mjs --in "$f" --out "${f%.jpg}_crop4.jpg" --crop 480,300,320,180 || echo "FAIL crop $f"
done
echo "done $(date +%H:%M:%S)"
