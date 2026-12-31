#!/usr/bin/env bash
# p2c_shots.sh - the six P2c review shots (3 cams x A/B) on the 3060, one staged
# dist, same cam per pair. --stage . ships the dist on the first run.
set -u
CAM='-2112.5,-4085.9,171.4,3.07,-0.1075'
AIR='-2112.5,-4085.9,571.4,3.07,-0.2618'
POSE='-2050,-4150,3.07,-0.02'
run() { local name=$1; shift; echo "== $name $(date +%H:%M:%S)"; node tools/lod_probe.mjs "$@" > "bench/arch/p2c_$name.out" 2>&1 || echo "FAIL $name"; }
run startA --url "/?seed=7&debug=1&bench=1&cam=$CAM&tree3d=0" --secs 1 --stage . --dist --shotStart shots/p2c/start_A_tree3d0.jpg
run startB --url "/?seed=7&debug=1&bench=1&cam=$CAM&tree3d=1" --secs 1 --dist --shotStart shots/p2c/start_B_tree3d1.jpg
run aerialA --url "/?seed=7&debug=1&bench=1&cam=$AIR&tree3d=0" --secs 1 --dist --shotStart shots/p2c/aerial_A_tree3d0.jpg
run aerialB --url "/?seed=7&debug=1&bench=1&cam=$AIR&tree3d=1" --secs 1 --dist --shotStart shots/p2c/aerial_B_tree3d1.jpg
run eyeA --url '/?seed=7&debug=1&bench=1&tree3d=0' --pose "$POSE" --secs 1 --dist --shotStart shots/p2c/eye_A_tree3d0.jpg
run eyeB --url '/?seed=7&debug=1&bench=1&tree3d=1' --pose "$POSE" --secs 1 --dist --shotStart shots/p2c/eye_B_tree3d1.jpg
echo DONE $(date +%H:%M)
