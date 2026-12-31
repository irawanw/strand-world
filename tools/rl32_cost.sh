#!/bin/bash
# tools/rl32_cost.sh - the CP3.2 cost round on the DEPLOYED artifact (planner 04:12: CHECKER
# 0.4 + "walk_fps c1 real vs &rk=GROUND, one arm per boot, gate delta <= 0.1 ms gpu.main").
# Serial by construction: one Chrome on the 3060 at a time, and no golden.mjs ship may land
# while a run renders (the 11-09 03:34 cams.json trap), so nothing here runs in parallel.
#   1 CHECKER 0.4: golden.mjs --base <url> boots the deployed preview, so the program row
#     (programs.failed) and consoleErrors are about what the user loads, not a staged dist.
#   2-3 the two arms, each in its OWN boot (one arm per invocation is walk_fps' rule).
set -x
cd /home/user/voxel_3js/strand
U=https://strand.example.com/preview
node tools/golden.mjs --label rl32_deploy_check --cams tools/golden_cams_c1.json \
  --noBuild --remoteDist --noRetry --base "$U" 2>&1 | tail -4
node tools/walk_fps.mjs --url "$U/?seed=7&pose=c1&bench=1&debug=1&real=1" --secs 12 --gpu 1 2>&1 | tail -2
node tools/walk_fps.mjs --url "$U/?seed=7&pose=c1&bench=1&debug=1&real=1&rk=GROUND" --secs 12 --gpu 1 2>&1 | tail -2
echo COST_DONE
