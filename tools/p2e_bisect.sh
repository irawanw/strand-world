#!/usr/bin/env bash
# p2e_bisect.sh - TEMP P2e: four one-shot arms at the pair_start cam on the 3060,
# each with a `?t3dbg=` switch that isolates one suspect for the dotted ground
# streak (far bark / ground mark / depth-only / no shadow casters). One staged
# dist. Deleted with the debug switches.
set -u
CAM='-2112.5,-4085.9,171.4,3.07,-0.1075'
U1="/?seed=7&debug=1&bench=1&cam=$CAM&tree3d=1"
mkdir -p bench/arch shots/p2e
run() { local name=$1; shift; echo "== $name $(date +%H:%M:%S)"; node tools/lod_probe.mjs "$@" > "bench/arch/p2e_$name.out" 2>&1 || echo "FAIL $name"; }
run bark    --url "$U1&t3dbg=bark"    --secs 1 --stage . --dist --shotStart shots/p2e/arm_bark.jpg
run mark    --url "$U1&t3dbg=mark"    --secs 1 --dist --shotStart shots/p2e/arm_mark.jpg
run depth   --url "$U1&t3dbg=depth"   --secs 1 --dist --shotStart shots/p2e/arm_depth.jpg
run noshadow --url "$U1&t3dbg=noshadow" --secs 1 --dist --shotStart shots/p2e/arm_noshadow.jpg
echo DONE $(date +%H:%M:%S)
