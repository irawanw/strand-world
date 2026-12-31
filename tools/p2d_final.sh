#!/usr/bin/env bash
# p2d_final.sh - the P2d sequence on the 3060, ONE staged dist (the caller builds it):
#  1) pair_start A|B re-shot on the fixed build (brief step 1),
#  2) the same cam with mid / far / mark disabled in turn (B arm only) - which
#     bucket draws the dotted white ground line,
#  3) the aerial + eye-level pairs re-shot,
#  4) the pair_eye walk, 2 A/B pairs (brief step 2).
# Output: shots/p2d/*.jpg + bench/arch/p2d_<name>.out. Same cams/flags as P2c.
set -u
CAM='-2112.5,-4085.9,171.4,3.07,-0.1075'
AIR='-2112.5,-4085.9,571.4,3.07,-0.2618'
POSE='-2050,-4150,3.07,-0.02'
U0="/?seed=7&debug=1&bench=1&cam=$CAM&tree3d=0"
U1="/?seed=7&debug=1&bench=1&cam=$CAM&tree3d=1"
mkdir -p bench/arch shots/p2d
run() { local name=$1; shift; echo "== $name $(date +%H:%M:%S)"; node tools/lod_probe.mjs "$@" > "bench/arch/p2d_$name.out" 2>&1 || echo "FAIL $name"; grep -o '"fps":{[^}]*}' "bench/arch/p2d_$name.out" | tail -c 160; echo; }
run startA --url "$U0" --secs 1 --stage . --dist --shotStart shots/p2d/start_A_tree3d0.jpg
run startB --url "$U1" --secs 1 --dist --shotStart shots/p2d/start_B_tree3d1.jpg
run isoMid --url "$U1&t3hide=mid" --secs 1 --dist --shotStart shots/p2d/iso_midoff.jpg
run isoFar --url "$U1&t3hide=far" --secs 1 --dist --shotStart shots/p2d/iso_faroff.jpg
run isoMark --url "$U1&t3hide=mark" --secs 1 --dist --shotStart shots/p2d/iso_markoff.jpg
run aerialA --url "/?seed=7&debug=1&bench=1&cam=$AIR&tree3d=0" --secs 1 --dist --shotStart shots/p2d/aerial_A_tree3d0.jpg
run aerialB --url "/?seed=7&debug=1&bench=1&cam=$AIR&tree3d=1" --secs 1 --dist --shotStart shots/p2d/aerial_B_tree3d1.jpg
run eyeA --url "/?seed=7&debug=1&bench=1&tree3d=0" --pose "$POSE" --secs 1 --dist --shotStart shots/p2d/eye_A_tree3d0.jpg
run eyeB --url "/?seed=7&debug=1&bench=1&tree3d=1" --pose "$POSE" --secs 1 --dist --shotStart shots/p2d/eye_B_tree3d1.jpg
run eyeWalkA1 --url "/?seed=7&debug=1&bench=1&tree3d=0" --mode walk --pose "$POSE" --secs 15 --dist
run eyeWalkB1 --url "/?seed=7&debug=1&bench=1&tree3d=1" --mode walk --pose "$POSE" --secs 15 --dist
run eyeWalkA2 --url "/?seed=7&debug=1&bench=1&tree3d=0" --mode walk --pose "$POSE" --secs 15 --dist
run eyeWalkB2 --url "/?seed=7&debug=1&bench=1&tree3d=1" --mode walk --pose "$POSE" --secs 15 --dist
echo DONE $(date +%H:%M)
