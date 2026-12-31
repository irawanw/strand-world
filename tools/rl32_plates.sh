#!/bin/bash
# tools/rl32_plates.sh - the CP3.2 plate round (planner 03:56 brief). ONE Chrome at a time,
# serial, one cam per run (RL3.1b: three runs died on the SECOND cam of a multi-cam list),
# every run under the golden flock. The first run builds THIS tree on the box (--buildOnBox:
# the box runs no build here) and stages it into ~/strand-bench-rf/dist; the rest render
# that same staged build (--noBuild --remoteDist) so all five plates are one artifact.
#   1 m1  ?real=1                 -> rl32_m1_real   (the CP3.2 arm)
#   2 m1  ?real=1&rk=GROUND       -> rl32_m1_nog    (the attribution arm)
#   3 c1  ?real=1                 -> rl32_c1_real   (blades unchanged, near box p50)
#   4 m1  ?real=1&dbg=1           -> rl32_m1_dbg1   (WHERE meadow_thatch wins = the gap box)
#   5 c1  live (no query)         -> rl32_live_c1   (the 0.000 % gate vs rl211g_live)
set -e
cd /home/user/voxel_3js/strand
G="node tools/golden.mjs --noRetry"
$G --label rl32_m1_real --cams tools/golden_cams_m1.json --query '&real=1' --buildOnBox 2>&1 | tail -3
$G --label rl32_m1_nog  --cams tools/golden_cams_m1.json --query '&real=1&rk=GROUND' --noBuild --remoteDist 2>&1 | tail -3
$G --label rl32_c1_real --cams tools/golden_cams_c1.json --query '&real=1' --noBuild --remoteDist 2>&1 | tail -3
$G --label rl32_m1_dbg1 --cams tools/golden_cams_m1.json --query '&real=1&dbg=1' --noBuild --remoteDist 2>&1 | tail -3
$G --label rl32_live_c1 --cams tools/golden_cams_c1.json --noBuild --remoteDist 2>&1 | tail -3
echo PLATES_DONE
