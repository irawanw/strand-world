#!/usr/bin/env bash
# p2d_eye.sh - P2d step 2: the pair_eye cam (x -2050, z -4150, yaw 3.07, pitch
# -0.02, the rig stands at ~1.7 m on the height field), WALK, 2 A/B pairs on ONE
# staged dist, arms alternating. Same tool and flags as the P2c runs, so the
# numbers are comparable to bench/arch/p2c_walk*.out.
set -u
POSE='-2050,-4150,3.07,-0.02'
U0="/?seed=7&debug=1&bench=1&tree3d=0"
U1="/?seed=7&debug=1&bench=1&tree3d=1"
mkdir -p bench/arch
run() { local name=$1; shift; echo "== $name $(date +%H:%M:%S)"; node tools/lod_probe.mjs "$@" > "bench/arch/p2d_$name.out" 2>&1 || echo "FAIL $name"; grep -o '"fps":{[^}]*}' "bench/arch/p2d_$name.out" | tail -c 220; echo; }
run eyeA1 --url "$U0" --mode walk --pose "$POSE" --secs 15 --stage . --dist
run eyeB1 --url "$U1" --mode walk --pose "$POSE" --secs 15 --dist
run eyeA2 --url "$U0" --mode walk --pose "$POSE" --secs 15 --dist
run eyeB2 --url "$U1" --mode walk --pose "$POSE" --secs 15 --dist
echo DONE $(date +%H:%M)
