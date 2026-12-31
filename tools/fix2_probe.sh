#!/usr/bin/env bash
# fix2_probe.sh - R2 FIX.2 step 1: which real term owns the near-black tail of the c1 box?
#
# Purpose: FIX.2's floor gate (near-box luminance p2 >= 9) needs ONE dial, and the honest
#   way to pick it is to kill one real group per boot and re-read p2 on the SAME box
#   (README 1.1: c1 near sward y 400-810). One arm per boot, one cam per run.
# usage: bash tools/fix2_probe.sh 'rk=GRADE' 'rk=SHADOW' ...   (each arm runs on `real=1`)
# Output: one line per arm: the label and plate_stats' p2/p50/p98 + G/R.
# Invariants: no build here (run `bash tools/rf.sh build` first); the plates land in
#   bench/golden/<label>/ and are NOT copied to bench/review (these are probes, not gates).
# How to change safely: one query per argument; never add a second cam to the file.
set -uo pipefail
cd "$(dirname "$0")/.."
for q in "$@"; do
  label="p2_${q//[=&]/_}"
  node tools/golden.mjs --label "$label" --cams tools/golden_cams_c1.json --query "&real=1&$q" \
    --noBuild --remoteDist --noRetry 2>&1 | tail -1
  f=bench/golden/$label/c1.png
  [ -f "$f" ] && printf '   %-18s %s\n' "$q" "$(nice -n 10 python3 tools/plate_stats.py "$f" 0,400,1920,410 | tail -1)" \
              || printf '   %-18s NO PLATE\n' "$q"
done
