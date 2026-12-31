#!/usr/bin/env bash
# rp1_shots.sh - the RP1 review shots (docs/arch/RP1_BRIEF.md gates) on the 3060.
# Purpose: `real0 | real1` PAIRS, one cam per image, full size, for u1fly / u2dash /
#   u3crisp / aer2b PLUS the eye-level cams grass_eye (user u2) and grass_c1 (user c1),
#   plus the dots plate: grass_eye with `?rkdef=0` (RL2.x plate, SPEC armed -> the
#   "dot light random on grass" the user saw) against the RP1 default (SPEC killed).
#
# THE TRAP (planner 11-15 00:35, cost a whole review round): `cam=` needs SIX parts
#   `x,z,y,yaw,pitch,tHours`. src/core/config.ts parseCam() returns null unless
#   parts.length === 6, and a null cam SILENTLY falls back to the default pose - a
#   five-part cam does NOT error, it just shoots the same aerial start pose every time.
#   The first RP1 set used five-part cams: all 10 images showed the same -4400,207
#   aerial HUD position and none of them showed the eye-level grass the pairs promised.
#   RULE: every cam here is SIX parts; before publishing, CHECK the HUD position of
#   each pulled image differs per cam (tools/rp1_hud_montage.sh cuts the HUD strip of
#   every shot into one image - read it once).
#
# How: ONE lod_probe boot per image against the staged dist (--dist: the box serves
#   its own dist, so this works BEFORE /preview carries the build). One Chrome at a
#   time: every boot goes through the box's golden flock. --secs 1 (a still, not a
#   bench). Crops (4x grass) are cut afterwards with tools/rp1_crop.mjs.
# Usage: tools/rp1_shots.sh          (build dist/ first: nice -n 10 npx vite build)
# Output: /var/tmp/strand/rp1-shots/<cam>_<arm>.jpg + /var/tmp/strand/rp1_<name>.out
#   (RULE 00:10: raw output stays off /home; only the final review jpgs get copied to
#   /var/www/strand/review/rp1/ afterwards, AFTER the HUD check).
set -u
OUT=/var/tmp/strand/rp1-shots
mkdir -p "$OUT" /var/tmp/strand
U1='-2008.9,-4366.2,184.0,3.8400,-1.0425,8.40'
U2='-1974.7,-4348.0,127.7,3.3975,-0.6575,8.40'
U3='-2731.2,-4672.0,691.9,2.1950,-0.4925,8.40'
AER='-2023.4,-4384.1,224.3,2.5600,-0.6625,8.40'
GEYE='-1822.7,-4012.0,15.0,1.8055,-0.0450,8.40'
GC1='-1813.72,-4050.18,19.25,2.878,-0.28,8.40'
run() { local name=$1; local url=$2; echo "== $name $(date +%H:%M:%S)";
  node tools/lod_probe.mjs --url "$url" --secs 1 --dist --stage . \
    --shotStart "$OUT/$name.jpg" > "/var/tmp/strand/rp1_$name.out" 2>&1 \
    || echo "FAIL $name"; }
for arm in 0 1; do
  run "u1fly_real$arm"   "/?seed=7&debug=1&bench=1&real=$arm&cam=$U1"
  run "u2dash_real$arm"  "/?seed=7&debug=1&bench=1&real=$arm&cam=$U2"
  run "u3crisp_real$arm" "/?seed=7&debug=1&bench=1&real=$arm&cam=$U3"
  run "aer2b_real$arm"   "/?seed=7&debug=1&bench=1&real=$arm&cam=$AER"
  run "grass_eye_real$arm" "/?seed=7&debug=1&bench=1&real=$arm&cam=$GEYE"
  run "grass_c1_real$arm"  "/?seed=7&debug=1&bench=1&real=$arm&cam=$GC1"
done
# the dots plate: same cam as grass_eye_real1, SPEC armed (RL2.x plate) vs RP1 default.
run "grass_eye_real1_rkdef0" "/?seed=7&debug=1&bench=1&real=1&rkdef=0&cam=$GEYE"
echo DONE $(date +%H:%M)
