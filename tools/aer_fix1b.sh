#!/usr/bin/env bash
# aer_fix1b.sh - R2 FIX.1b: measure the AERIAL gate on cams that are actually flying.
#
# Why (executor 11-12 13:50). FIX.1's gate named aer2 (y 60) and aer3 (y 120) as "the
# same line of sight at 60 and 120 m". The ground under (-2023.4,-4384.1) is 164.3 m
# (tools/aer_clearance.mjs), so both cams are INSIDE the hill - 104 m and 44 m under the
# surface. aer2 produced no plate at all and aer3's plate is haze (mean luminance 213
# live / 218 real, bench/review/rl2fix1/aer3_*.png), which is why "aer3 has no
# vegetation-mask pixels". The aerial gate has never been measured at 60 or 120 m.
# This tool measures it, on cams defined by ground CLEARANCE (y = ground + 60 / + 120).
#
# Modes:
#   bash tools/aer_fix1b.sh probe [cam] [query]
#       one Chrome on the rf build; prints what the PAGE thinks: camY, its own
#       heightAt(camX,camZ), the clearance, and the uAir every material was handed
#       (bench/remote/air_probe.mjs). Settles whether uAir is 0 or 0.085 at aer1.
#   bash tools/aer_fix1b.sh plates [cams...]
#       one golden run per (cam, mode), mode = live ('') and real ('&real=1'), and
#       copies each plate to bench/review/rl2fix1b/<label>.png.
#       Default cams: aer2b aer3b aerDb (the corrected row in tools/aer*b_cam.json).
#   bash tools/aer_fix1b.sh arms [cams...]
#       FIX.1c step 3 (planner 21:50): one golden run per (cam, aerial-albedo arm) -
#       `?aerSrc=mean|tips|live` x `?aerK=0.5|1`, plus the live page as the
#       denominator - into bench/review/rl2fix1c/<cam>_<arm>.png. Seven runs per cam,
#       one Chrome per run, still under the golden flock. meanK05 IS the shipped look.
#
# Invariants: ONE Chrome at a time under the golden flock; never pkill chrome there;
# the build must already exist (`bash tools/rf.sh build`) - this never builds; one cam
# per cams file, because a two-cam file dies at the screenshot (tools/aer_fix1.sh).
# How to change safely: the cam strings ARE the definition of the gate - if you move
# one, re-run tools/aer_clearance.mjs on it first and keep the clearance in the note.
set -uo pipefail
HOST=user@gpu-box.local
R=/home/user/strand-bench-rf
LOCK=/home/user/strand-golden.lock
RSHOTS=$R/shots/golden
SSH=(-o BatchMode=yes -o ConnectTimeout=8)
AER1='-2023.4,-4384.1,174.6,2.5600,-0.6625,8.40'
OUT=bench/review/rl2fix1b
cd "$(dirname "$0")/.."
MODE=${1:?usage: aer_fix1b.sh probe|plates [..]}

if [ "$MODE" = probe ]; then
  CAM=${2-$AER1}
  QUERY=${3-'&real=1'}
  rsync -a bench/remote/air_probe.mjs bench/remote/lib bench/remote/chrome-flags.mjs "$HOST:$R/"
  ssh "${SSH[@]}" "$HOST" \
    "cd $R && flock $LOCK -c 'nice -n 10 timeout 150 node air_probe.mjs \
      --cam \"$CAM\" --query \"$QUERY\"'"
  exit $?
fi

if [ "$MODE" = arms ]; then
  OUT=bench/review/rl2fix1c
  # <arm>|<query>. meanK05 IS the shipped look (source `mean`, k 0.5); `live` is the
  # live page, the denominator of the real/live luminance gate.
  ARMS=("meanK05|&real=1&aerSrc=mean&aerK=0.5" "meanK1|&real=1&aerSrc=mean&aerK=1"
        "tipsK05|&real=1&aerSrc=tips&aerK=0.5" "tipsK1|&real=1&aerSrc=tips&aerK=1"
        "liveK05|&real=1&aerSrc=live&aerK=0.5" "liveK1|&real=1&aerSrc=live&aerK=1")
else
  ARMS=("live|" "real|&real=1")
fi

mkdir -p "$OUT"
for name in ${2:-aer2b aer3b aerDb}; do
  cams="tools/${name}_cam.json"
  [ -f "$cams" ] || { echo "no $cams"; continue; }
  for a in "${ARMS[@]}"; do
    arm=${a%%|*}; q=${a#*|}
    label="${name}_${arm}"
    echo "=== $label  query='$q'"
    node tools/golden.mjs --label "$label" --cams "$cams" --noBuild --remoteDist --noRetry \
      --query "$q" 2>&1 | tail -3
    plate="bench/golden/$label/$name.png"
    if [ ! -f "$plate" ]; then
      scp -q -o BatchMode=yes "$HOST:$RSHOTS/$label/$name.png" "bench/golden/$label/" 2>/dev/null \
        || ssh "${SSH[@]}" "$HOST" "cat $RSHOTS/$label/$name.png" > "$plate"
    fi
    cp "$plate" "$OUT/$label.png" 2>/dev/null \
      && echo "   plate: $OUT/$label.png ($(stat -c %s "$OUT/$label.png" 2>/dev/null) bytes)" \
      || echo "   NO PLATE for $label"
  done
done
echo "done"
