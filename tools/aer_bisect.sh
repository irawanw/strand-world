#!/usr/bin/env bash
# aer_bisect.sh - FIX.1 step 1 (docs/realism/R2_FIX.md): WHICH arm removes the hard
# disc under the camera at aer1. The planner's rule is "find it by arm bisect, do
# not guess", so every arm gets its own golden run at the SAME cam and the SAME
# build - the arms are URL params, so one `tools/rf.sh build` serves them all.
#
# One run at a time, each under the remote 60 s timeout and ~/strand-golden.lock
# (golden.mjs takes the flock itself). Plates are copied into bench/review/aer/
# INSIDE the same call as the run: golden.mjs clears bench/golden/<label> at the
# START of every run (docs/TUNING.md plate-handling trap).
#
# usage:  bash tools/aer_bisect.sh
#         bash tools/aer_bisect.sh "<tag>|<query>" ...   # your own arm list
set -u
cd "$(dirname "$0")/.."
mkdir -p bench/review/aer

run() { # <tag> <query>
  local tag="$1" q="$2"
  echo "--- $tag   query: $q"
  node tools/golden.mjs --label "aer_$tag" --cams tools/aer_cams.json \
    --query "$q" --noBuild --remoteDist --noRetry 2>&1 |
    grep -aE "^aer1 |programs|Error|error|FAIL|timeout" | head -4
  cp "bench/golden/aer_$tag/aer1.png" "bench/review/aer/$tag.png" 2>/dev/null ||
    echo "  NO PLATE for $tag"
}

if [ $# -gt 0 ]; then
  for spec in "$@"; do run "${spec%%|*}" "${spec#*|}"; done
else
  # the disc suspects, in the order the brief lists them (R2_FIX.md:6)
  run base "&real=1"
  run cards "&real=1&rk=CARDS"
  run standin "&real=1&tk=STANDIN"
  run rkstandin "&real=1&rk=STANDIN"
  run norm "&real=1&tk=NORM"
  run micro "&real=1&tk=MICRO"
  run mott "&real=1&tk=MOTT"
  run shape "&real=1&rk=SHAPE"
  run tint "&real=1&rk=TINT"
fi
