#!/bin/sh
# pt11shot.sh - PT.11's ONLY shot tool (playbook section 4): ONE run = 2 cams x
# (base + arm) = 4 captures -> 2 hstack pairs. Runs on the 3060 via ssh under
# flock; record_clock over the mp4 it produces, frames grabbed + hstacked with
# ffmpeg there; the pair PNGs are pulled back to dev-box. PNG only, never mp4.
#
# usage: tools/pt11shot.sh <distDir> <step> "<armQuery>" [BASE_Q]
#   <distDir>  dist dir name under ~/strand-bench on the 3060 (e.g. dist-pt11s2)
#   <step>     step label for the file names (e.g. S2 -> PT11S2)
#   <armQuery> arm URL params appended to the base (e.g. "g11=1")
#   BASE_Q     optional URL params appended to the BASE side only (e.g. "g11=1&g11look=0")
# base = seed=7&wind=0[&BASE_Q] ; arm = seed=7&wind=0&<armQuery>
# cams: meadow  -2638.2,-4731.5,650.5,2.0223,0.0675,8.4
#       farhill -2645.0,-4727.3,650.6,8.2630,0.1450,8.4
# writes /var/www/strand/rec1214/<HHMM>_PT11<step>_<cam>_base-vs-arm.png (dev-box).
set -eu

DIST=${1:?usage: pt11shot.sh <distDir> <step> "<armQuery>"}
STEP=${2:?usage: pt11shot.sh <distDir> <step> "<armQuery>"}
ARM_Q=${3:?usage: pt11shot.sh <distDir> <step> "<armQuery>"}
BASE_Q=${4:-}
HHMM=$(date +%H%M)
HOST=user@gpu-box.local
OUT=/var/www/strand/rec1214
MEADOW="-2638.2,-4731.5,650.5,2.0223,0.0675,8.4"
FARHILL="-2645.0,-4727.3,650.6,8.2630,0.1450,8.4"

ssh "$HOST" bash -s <<EOF
set -eu
DIST="\$HOME/strand-bench/$DIST"; STEP="$STEP"; ARM="$ARM_Q"; BASE="$BASE_Q"; HHMM="$HHMM"
REC=/var/tmp/strand/rec
mkdir -p "\$REC"
for spec in "meadow $MEADOW" "farhill $FARHILL"; do
  set -- \$spec; CAM=\$1; POS=\$2
  for arm in base arm; do
    if [ "\$arm" = arm ]; then Q="seed=7&wind=0\${ARM:+&\$ARM}"; else Q="seed=7&wind=0\${BASE:+&\$BASE}"; fi
    flock ~/strand-golden.lock timeout 600 node ~/strand-bench/record_clock.mjs \\
      --dist "\$DIST" --url "http://x/x10pre/?cam=\$POS&\${Q}" \\
      --warm 60 --secs 0.2 --fps 5 --keys "" \\
      --out "/var/tmp/strand/rec/pt11\${STEP}_\${CAM}_\${arm}.mp4" 2>&1 | tail -1
    ffmpeg -hide_banner -loglevel error -y -i "\$REC/pt11\${STEP}_\${CAM}_\${arm}.mp4" -frames:v 1 "\$REC/pt11\${STEP}_\${CAM}_\${arm}.png"
    rm -f "\$REC/pt11\${STEP}_\${CAM}_\${arm}.mp4"
  done
  rm -f "\$REC/\${HHMM}_PT11\${STEP}_\${CAM}_base-vs-arm.png"
  ffmpeg -hide_banner -loglevel error -y \\
    -i "\$REC/pt11\${STEP}_\${CAM}_base.png" -i "\$REC/pt11\${STEP}_\${CAM}_arm.png" \\
    -filter_complex hstack -frames:v 1 "\$REC/\${HHMM}_PT11\${STEP}_\${CAM}_base-vs-arm.png"
done
ls -la "\$REC"/\${HHMM}_PT11\${STEP}_*_base-vs-arm.png
EOF

for cam in meadow farhill; do
  ssh "$HOST" "cat /var/tmp/strand/rec/${HHMM}_PT11${STEP}_${cam}_base-vs-arm.png" \
    > "${OUT}/${HHMM}_PT11${STEP}_${cam}_base-vs-arm.png"
  echo "${OUT}/${HHMM}_PT11${STEP}_${cam}_base-vs-arm.png"
done
