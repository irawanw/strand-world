#!/usr/bin/env bash
# tools/rl213_arms.sh - RL2.13 step 1 (planner 11-14 05:20): WHICH real arm makes the
# sward crisper than live at u3crisp?
#
# Why: the user's 11-14 05:00 complaint ("crisp not smooth grass compare with live,
# really not comfortable in eye even antialiasing and resolution set to max") is a
# HIGH-FREQUENCY problem, not a colour one. tools/hf_box.py measures it on a plate box:
# mean abs 4-neighbour Laplacian / mean grey. Today live 8.08/28.45 = 0.284, real
# 19.61/45.42 = 0.432 (1.5x), and `?rk=GROUND` barely moves it - so the BLADES own it.
# Each `?rk=` arm is a COMPILE-TIME define read once at boot, so every arm needs its own
# Chrome boot: one run at a time, serially, each under the 3060's golden flock
# (tools/golden.mjs holds it). The first run builds THIS tree on the box (--buildOnBox);
# every later run renders that same staged build (--noBuild --remoteDist), so all plates
# are one artifact and only the query differs.
#
# Usage: bash tools/rl213_arms.sh                 # the planner's nine arms + both refs
#        bash tools/rl213_arms.sh STRIP SPEC      # a subset (labels only)
# Output: bench/review/rl213/<label>.png plus one HF line per plate on stdout:
#         `<label> lap <f> mean <f> ratio <f>` and, for an arm, `vs live <f>` - the
#         number the brief gates at <= 1.15x live.
# Invariants: never two Chrome runs at once (the flock plus this serial loop); no local
#   build; a plate whose md5 equals `real` is a DEAD arm (the token is not a define that
#   exists), not evidence. A run that dies is reported and the loop continues.
# How to change safely: keep one arm per invocation of golden.mjs; do not add a second
#   cam to the list (RL3.1b: multi-cam runs die on the second cam).
set -uo pipefail
cd "$(dirname "$0")/.."
OUT=bench/review/rl213
CAMS=tools/u3crisp.json
mkdir -p "$OUT"
G="timeout 300 node tools/golden.mjs --noRetry --cams $CAMS"

plate() { # <label> -> local png path (golden.mjs fetches it; ssh cat as the fallback)
  local l=$1
  local p="bench/golden/$l/u3crisp.png"
  [ -s "$p" ] || ssh -o BatchMode=yes -o ConnectTimeout=8 user@gpu-box.local \
    "cat ~/strand-bench-rf/shots/$l/u3crisp.png" > "$p" 2>/dev/null
  echo "$p"
}

measure() { # <label> <live-ratio-or-empty>
  local p; p=$(plate "rl213_$1")
  if [ ! -s "$p" ]; then echo "$1 NO PLATE"; return; fi
  cp "$p" "$OUT/$1.png"
  local line; line=$(python3 tools/hf_box.py "$p" 200 300 1700 780)
  local r; r=$(echo "$line" | sed -n 's/.*ratio \([0-9.]*\).*/\1/p')
  if [ -n "${2:-}" ]; then
    echo "$1 $line  vs live $(python3 -c "print(f'{$r/$2:.2f}')")"
  else
    echo "$1 $line"
  fi
}

if [ $# -eq 0 ]; then
  echo "=== build on box + real baseline"
  $G --label rl213_real --query '&real=1' --buildOnBox 2>&1 | tail -2
  echo "=== live reference"
  $G --label rl213_live --noBuild --remoteDist 2>&1 | tail -2
  ARMS="STRIP SPEC LIGHT TNORMAL MINPX SHAPE TINT GRADE SHADOW"
else
  ARMS="$*"
  $G --label rl213_real --query '&real=1' --noBuild --remoteDist 2>&1 | tail -2
fi

LIVE_RATIO=""
if [ -s bench/golden/rl213_live/u3crisp.png ]; then
  LIVE_RATIO=$(python3 tools/hf_box.py bench/golden/rl213_live/u3crisp.png 200 300 1700 780 \
    | sed -n 's/.*ratio \([0-9.]*\).*/\1/p')
fi
measure real "$LIVE_RATIO"
measure live "$LIVE_RATIO"
for a in $ARMS; do
  echo "=== arm $a"
  $G --label "rl213_$a" --query "&real=1&rk=$a" --noBuild --remoteDist 2>&1 | tail -2
  measure "$a" "$LIVE_RATIO"
done
echo ARMS_DONE
