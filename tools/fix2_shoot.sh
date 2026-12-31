#!/usr/bin/env bash
# fix2_shoot.sh - R2 FIX.2 (docs/realism/R2_FIX.md): the eye-level gate plates.
#
# Purpose: shoot the four plates FIX.2's gates are read from, for one stage of the work:
#   c1 and m1, each in LIVE (the reference) and in REAL (the arm under test).
#   m1 is the macro cam and MUST carry `crouch=1` (tools/realism_cams.json m1 note: the y
#   in the string is only the start; the crouch stance drops the eye to 0.85 m).
# usage: bash tools/fix2_shoot.sh <suffix>      e.g. before | after
# Outputs: bench/golden/fix2_<cam>_<suffix>/<cam>.png + bench/review/rl2fix2/<cam>_<suffix>.png
# Invariants: one cam per run (tools/golden.mjs:65 - the boot is ~30 s, the remote budget
#   is 60 s), one run at a time (the box flock), no build here (`bash tools/rf.sh build`).
# How to change safely: the queries below ARE the arms; add `&rk=MINPX` to the real ones to
#   shoot the kill-arm pair, and never add a second cam to a file.
set -uo pipefail
cd "$(dirname "$0")/.."
SUF=${1:?usage: fix2_shoot.sh '<suffix>'}
HOST=user@gpu-box.local
RSHOTS=/home/user/strand-bench-rf/shots/golden
OUT=bench/review/rl2fix2
mkdir -p "$OUT"

run() { # label camsFile query
  local label=$1 cams=$2 query=$3 cam
  cam=$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))[0].name)' "$cams")
  echo "=== $label  ($cams)  query='$query'"
  node tools/golden.mjs --label "$label" --cams "$cams" --query "$query" --noBuild --remoteDist --noRetry 2>&1 | tail -3
  if [ ! -f "bench/golden/$label/$cam.png" ]; then
    ssh -o BatchMode=yes "$HOST" "cat $RSHOTS/$label/$cam.png" > "bench/golden/$label/$cam.png" 2>/dev/null
  fi
  cp "bench/golden/$label/$cam.png" "$OUT/$label.png" 2>/dev/null \
    && echo "   plate: $OUT/$label.png ($(stat -c %s "$OUT/$label.png" 2>/dev/null) bytes)" \
    || echo "   NO PLATE for $label"
}

run "c1_live_$SUF"  tools/golden_cams_c1.json ''
run "c1_real_$SUF"  tools/golden_cams_c1.json '&real=1'
run "m1_live_$SUF"  tools/golden_cams_m1.json '&crouch=1'
run "m1_real_$SUF"  tools/golden_cams_m1.json '&real=1&crouch=1'
echo done
