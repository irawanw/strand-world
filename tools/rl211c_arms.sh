#!/usr/bin/env bash
# rl211c_arms.sh - RL2.11c (planner 00:03): which real arm owns the dotted square in
# box 688,137,744,183 on real c1?
#
# Why: the RL2.11 bisect killed CARDS TREE BUSH PALM IMPOSTOR MOTT STANDIN and the star
# hash - all 0 px in that box. The planner's next arms are SHADOW/FOG/BLOOM/CLOUD, then
# SCATTER/FORB/CAUSTICS. Each arm needs its OWN Chrome boot (the kill define is read once
# at boot), so this is a serial loop, one Chrome at a time, under the golden flock.
#
# Usage: bash tools/rl211c_arms.sh <arm> [<arm> ...]
#        arm = <label>|<query>  e.g.  SHADOW|'&real=1&rk=SHADOW'
#        The baseline is the plain real plate: `real|'&real=1'`.
# Output: bench/review/rl211c/<label>.png (the pulled c1 plate) and the box metric line
#         from tools/box_diff.mjs against bench/review/rl211c/real.png.
# Invariants: the build must already be staged on the box (`bash tools/rf.sh build`);
# this never builds. One Chrome at a time (golden.mjs holds ~/strand-golden.lock), never
# pkill chrome there, and a plate that is byte-identical to the baseline means the token
# is NOT in src/debug/kills.ts - a dead arm, not evidence.
# How to change safely: keep <label>|<query> pairs; the query is pasted into the page URL
# after seed/pose, so it must start with '&'.
set -uo pipefail
HOST=user@gpu-box.local
R=/home/user/strand-bench-rf
LOCK=/home/user/strand-golden.lock
SSH=(-o BatchMode=yes -o ConnectTimeout=8)
OUT=bench/review/rl211c
cd "$(dirname "$0")/.."
mkdir -p "$OUT"

for a in "$@"; do
  label=${a%%|*}
  q=${a#*|}
  echo "=== $label query='$q'"
  timeout 300 node tools/golden.mjs --label "rl211c_$label" --cams tools/golden_cams_c1.json \
    --noBuild --remoteDist --noRetry --query "$q" 2>&1 | tail -2
  plate="bench/golden/rl211c_$label/c1.png"
  if [ ! -f "$plate" ]; then
    ssh "${SSH[@]}" "$HOST" "cat $R/shots/golden/rl211c_$label/c1.png" > "$plate" 2>/dev/null
  fi
  if [ -s "$plate" ]; then
    cp "$plate" "$OUT/$label.png"
    md5sum "$plate" | cut -c1-12 | tr '\n' ' '
    if [ -f "$OUT/real.png" ] && [ "$label" != real ]; then
      node tools/box_diff.mjs "$OUT/real.png" "$OUT/$label.png" 688 137 744 183 8 | tail -1
    else
      echo ""
    fi
  else
    echo "   NO PLATE for $label"
  fi
done
echo done
