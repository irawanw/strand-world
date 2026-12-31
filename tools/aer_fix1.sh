#!/usr/bin/env bash
# aer_fix1.sh - R2 FIX.1 gate plates, one cam per golden run (docs/realism/R2_FIX.md).
#
# Purpose: shoot the aerial triple the brief asks for (live | before | after) at aer1,
#   the two extra gate heights aer2/aer3, the live golden gate cam, and a live c1 -
#   each as its OWN run, because the remote budget is 60 s and the boot is ~30 s
#   (tools/golden.mjs:65, user rule 11-07 "shrink the tool, not the limit").
# Outputs: bench/golden/<label>/<cam>.png plus a copy in bench/review/rl2fix1/<label>.png
#   made IN THE SAME call (the runner leaves the plate on the box when its CDP close
#   dies - the fallback scp below is what actually brings aerial plates home).
# Invariants: one golden.mjs at a time (the box flock), no build here (stage the dist
#   with `bash tools/rf.sh build` first), and the query strings are exactly the arms
#   the brief names: live = '', before = '&real=1&rk=AIR', after = '&real=1'.
# How to change safely: keep one cam per file; a two-cam file dies at the screenshot
#   and looks like a shader failure (bench/2026-11-11_cp25_evidence.json tool_note).
set -uo pipefail
cd "$(dirname "$0")/.."
HOST=user@gpu-box.local
RSHOTS=/home/user/strand-bench-rf/shots/golden
OUT=bench/review/rl2fix1
mkdir -p "$OUT"

run() { # label camsFile query [against]
  local label=$1 cams=$2 query=${3:-} against=${4:-} cam
  cam=$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))[0].name)' "$cams")
  echo "=== $label  ($cams)  query='$query' against='$against'"
  local args=(--label "$label" --cams "$cams" --noBuild --remoteDist --noRetry)
  [ -n "$query" ] && args+=(--query "$query")
  [ -n "$against" ] && args+=(--against "$against")
  node tools/golden.mjs "${args[@]}" 2>&1 | tail -5
  if [ ! -f "bench/golden/$label/$cam.png" ]; then
    echo "   local plate missing - scp from the box"
    scp -q -o BatchMode=yes "$HOST:$RSHOTS/$label/$cam.png" "bench/golden/$label/" 2>/dev/null \
      || ssh -o BatchMode=yes "$HOST" "cat $RSHOTS/$label/$cam.png" > "bench/golden/$label/$cam.png"
  fi
  cp "bench/golden/$label/$cam.png" "$OUT/$label.png" 2>/dev/null \
    && echo "   plate: $OUT/$label.png ($(stat -c %s "$OUT/$label.png" 2>/dev/null) bytes)" \
    || echo "   NO PLATE for $label"
}

# the live golden gate: must come back 0.000 % against the accepted label.
run fix1_g5  tools/golden_cams_g5.json '' rl27
run aer1_live   tools/aer1_cam.json ''
run aer1_before tools/aer1_cam.json '&real=1&rk=AIR'
run aer1_after  tools/aer1_cam.json '&real=1'
run aer2_live   tools/aer2_cam.json ''
run aer2_after  tools/aer2_cam.json '&real=1'
run aer3_live   tools/aer3_cam.json ''
run aer3_after  tools/aer3_cam.json '&real=1'
run fix1_c1     tools/golden_cams_c1.json ''
echo "done"
