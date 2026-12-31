#!/usr/bin/env bash
# p2c_runs.sh - the P2c measurement sequence on the 3060, one staged dist, arms
# alternating back to back (same-window ABABAB, P2b method). Cam A = route fly.
# Output: bench/arch/p2c_<name>.out per run (SUMMARY + JSON); shots pulled to shots/p2c/.
set -u
CAM='-2112.5,-4085.9,171.4,3.07,-0.1075'
URL0="/?seed=7&debug=1&bench=1&cam=$CAM&tree3d=0"
URL1="/?seed=7&debug=1&bench=1&cam=$CAM&tree3d=1"
mkdir -p bench/arch shots/p2c
run() { local name=$1; shift; echo "== $name $(date +%H:%M:%S)"; node tools/lod_probe.mjs "$@" > "bench/arch/p2c_$name.out" 2>&1 || echo "FAIL $name"; grep -o 'SUMMARY {.*"fps":[^}]*}' "bench/arch/p2c_$name.out" | tail -c 200; echo; }
run flyA1 --url "$URL0" --mode fly --secs 15 --stage . --dist --shotStart shots/p2c/start_A_tree3d0.jpg
run flyB1 --url "$URL1" --mode fly --secs 15 --dist --shotStart shots/p2c/start_B_tree3d1.jpg
run flyA2 --url "$URL0" --mode fly --secs 15 --dist
run flyB2 --url "$URL1" --mode fly --secs 15 --dist
run flyA3 --url "$URL0" --mode fly --secs 15 --dist
run flyB3 --url "$URL1" --mode fly --secs 15 --dist
run walkA1 --url "$URL0" --mode walk --secs 15 --dist
run walkB1 --url "$URL1" --mode walk --secs 15 --dist
run walkA2 --url "$URL0" --mode walk --secs 15 --dist
run walkB2 --url "$URL1" --mode walk --secs 15 --dist
run aerialA --url '/?seed=7&debug=1&bench=1&cam=-2112.5,-4085.9,571.4,3.07,-0.2618&tree3d=0' --secs 1 --dist --shotStart shots/p2c/aerial_A_tree3d0.jpg
run aerialB --url '/?seed=7&debug=1&bench=1&cam=-2112.5,-4085.9,571.4,3.07,-0.2618&tree3d=1' --secs 1 --dist --shotStart shots/p2c/aerial_B_tree3d1.jpg
run eyeA --url '/?seed=7&debug=1&bench=1&tree3d=0' --pose '-2050,-4150,3.07,-0.02' --secs 1 --dist --shotStart shots/p2c/eye_A_tree3d0.jpg
run eyeB --url '/?seed=7&debug=1&bench=1&tree3d=1' --pose '-2050,-4150,3.07,-0.02' --secs 1 --dist --shotStart shots/p2c/eye_B_tree3d1.jpg
echo DONE $(date +%H:%M)
