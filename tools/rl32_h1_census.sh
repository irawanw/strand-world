#!/bin/bash
# tools/rl32_h1_census.sh - the h1 CONTENT census RL3.1b owed (planner 03:55: "shoot h1 as a
# single cam"; three earlier runs died on the SECOND cam of a multi-cam list).
# One cam (h1), two builds, strictly serial - never two golden.mjs drivers at once (the
# cams.json ship is outside the run flock, 11-09 03:34 trap).
#   A: this tree (RL3.1b HEAD)  -> bench/golden/rl32_h1_real
#   B: the RL2.11g baseline worktree, whose dist was staged at 03:13 and whose
#      bench/remote/golden.mjs carries the same cover counters -> rl211g_h1_real_base
# Chrome runs only on the 3060; --buildOnBox because this box runs no build.
set -x
MAIN=/home/user/voxel_3js/strand
BASE=/home/user/strand-rl211g

cd "$MAIN" || exit 1
node tools/golden.mjs --label rl32_h1_real --cams tools/golden_cams_h1.json \
  --query '&real=1' --buildOnBox --noRetry 2>&1 | tail -6

cd "$BASE" || exit 1
cp "$MAIN/tools/golden_cams_h1.json" tools/golden_cams_h1.json
node tools/golden.mjs --label rl211g_h1_real_base --cams tools/golden_cams_h1.json \
  --query '&real=1' --noBuild --localDist --noRetry 2>&1 | tail -6
mkdir -p "$MAIN/bench/golden/rl211g_h1_real_base"
cp -a bench/golden/rl211g_h1_real_base/golden.json "$MAIN/bench/golden/rl211g_h1_real_base/golden.json"
echo CENSUS_DONE
