#!/usr/bin/env bash
# p2c_bench2.sh - the SAME ABABAB fly + ABAB walk arms re-run on the FINAL P2c
# build (step1b aggregate normals + step2 cost). Same cams, same tool, one dist.
set -u
CAM='-2112.5,-4085.9,171.4,3.07,-0.1075'
URL0="/?seed=7&debug=1&bench=1&cam=$CAM&tree3d=0"
URL1="/?seed=7&debug=1&bench=1&cam=$CAM&tree3d=1"
run() { local name=$1; shift; echo "== $name $(date +%H:%M:%S)"; node tools/lod_probe.mjs "$@" > "bench/arch/p2c_$name.out" 2>&1 || echo "FAIL $name"; }
run flyA1 --url "$URL0" --mode fly --secs 15 --stage . --dist
run flyB1 --url "$URL1" --mode fly --secs 15 --dist
run flyA2 --url "$URL0" --mode fly --secs 15 --dist
run flyB2 --url "$URL1" --mode fly --secs 15 --dist
run flyA3 --url "$URL0" --mode fly --secs 15 --dist
run flyB3 --url "$URL1" --mode fly --secs 15 --dist
run walkA1 --url "$URL0" --mode walk --secs 15 --dist
run walkB1 --url "$URL1" --mode walk --secs 15 --dist
run walkA2 --url "$URL0" --mode walk --secs 15 --dist
run walkB2 --url "$URL1" --mode walk --secs 15 --dist
echo DONE $(date +%H:%M)
