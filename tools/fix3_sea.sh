#!/usr/bin/env bash
# fix3_sea.sh - FIX.3 step 1 (docs/realism/R2_FIX.md): where are the sea's GPU
# milliseconds at the AERIAL cam?
#
# Purpose: the user's HUD line at aer1 read `gpu=10.6ms+sea11.2ms` (the sea is
# ~2 ms on a walk cam). The HUD's `sea` number is hudSampler.ts's sum of every
# `sea.*` GPU segment, so this tool runs bench/remote/gpu_segments.mjs on the
# 3060 against the rf build and prints that same sum split into the sea's own
# named segments (sea.sim / sea.shore / sea.caustics / sea.refract /
# sea.reflect), plus `main`, fps and draw calls.
#
# Mode 1 - the segment table (the HUD's own quantity):
#   bash tools/fix3_sea.sh <label> [query] [poses]
#   bash tools/fix3_sea.sh aer1_live ''
#   bash tools/fix3_sea.sh aer1_real '&real=1'
# <poses> is gpu_segments' own spec list: `name@x:z:y:yaw:pitch:tHours`, comma
# separated - the SAME six numbers as a golden cam string, colons for commas.
#
# Mode 2 - the ledger's own still row at the cam (fps/p50/p99, CPU ms, calls,
# TRIANGLES, and the sim's CPU EMA `gpuSea`), from bench/remote/bench.mjs:
#   bash tools/fix3_sea.sh flags <label> [query] [cam-string]
# The build is the rf build (~/strand-bench-rf/dist), never a stale local dist.
#
# Output: bench/fix3_<label>.json (the raw tool JSON) + the table on stdout.
#
# Invariants: ONE Chrome, ONE run, under the golden flock (the box is shared);
# never pkill chrome there; the build must already exist (`bash tools/rf.sh
# build`) - this script never builds, so a stale dist is visible in the label.
# How to change safely: the sea rows come from the steady-state PASS window
# (--passFrames), where every segment gets its own query; those rows rank the
# passes but OVER-READ the frame (one barrier per query pair, and on a CPU-bound
# frame they also absorb the CPU's issue gaps). Only the hide-sweep rows are
# single-query spans, and the sea's passes need no hiding.
set -euo pipefail
HOST=user@gpu-box.local
R=/home/user/strand-bench-rf
LOCK=/home/user/strand-golden.lock
SSH=(-o BatchMode=yes -o ConnectTimeout=8)
cd "$(dirname "$0")/.."
MODE=${1:?usage: fix3_sea.sh <label|flags> [query] [poses]}
AER1='-2023.4,-4384.1,174.6,2.5600,-0.6625,8.40'

if [ "$MODE" = flags ]; then
  LABEL=${2:?usage: fix3_sea.sh flags <label> [query] [cam-string]}
  QUERY=${3-}
  CAM=${4-$AER1}
  JSON=bench/fix3_${LABEL}.json
  rsync -a bench/remote/bench.mjs bench/remote/lib bench/remote/chrome-flags.mjs "$HOST:$R/"
  ssh "${SSH[@]}" "$HOST" \
    "cd $R && flock $LOCK -c 'nice -n 10 node bench.mjs --res 1920x1080 \
      --quality high --seed 7 --seconds 6 --poseSeconds 6 \
      --cam \"$CAM\" --poses \"cam:$CAM\" --query \"$QUERY\"'" >"$JSON"
  python3 - "$JSON" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
for pose, r in (d.get('poses') or {}).items():
    print(f"{pose}: fps {r['fps']} p50 {r['p50']} p95 {r['p95']} p99 {r['p99']}")
    print(f"  gpu main {r['gpuScene']} ms  gpu sea.sim {r['gpuSea']} ms  "
          f"cpu {r['cpuFrameMs']} ms/frame")
    print(f"  calls {r['calls']}  triangles {r['triangles']}  "
          f"cam {r['camX']},{r['camZ']},{r['camY']}")
f = d.get('flight') or {}
print('flight sea state:', {k: f.get(k) for k in
      ('seaInRange', 'refractionDrawn', 'reflectionDrawn', 'seaMs', 'oceanMs', 'fps')})
PY
  exit 0
fi

LABEL=$MODE
QUERY=${2-}
POSES=${3-'aer1@-2023.4:-4384.1:174.6:2.5600:-0.6625:8.40'}
JSON=bench/fix3_${LABEL}.json

rsync -a bench/remote/gpu_segments.mjs bench/remote/chrome-flags.mjs "$HOST:$R/"
ssh "${SSH[@]}" "$HOST" \
  "cd $R && flock $LOCK -c 'nice -n 10 node gpu_segments.mjs --res 1920x1080 \
    --quality high --seed 7 --frames 8 --passFrames 40 --vsync off \
    --poses \"$POSES\" --query \"$QUERY\"'" >"$JSON"
python3 - "$JSON" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
print(d['gpu'], d['res'], d['quality'], 'seed', d['seed'], 'vsync', d['vsync'])
for name, r in d['poses'].items():
    seg, pas = r.get('segments') or {}, r.get('passSegments') or {}
    sea_hud = sum(v for k, v in pas.items() if k.startswith('sea.'))
    print(f"\n{name}: fps {r['fps']} calls {r.get('calls')} "
          f"main {seg.get('main')} ms  cpu {r['cpuMs']['frame']} ms/frame "
          f"(pass window {r['passFps']} fps)")
    print(f"  HUD sea sum over the pass window = {sea_hud:.2f} ms")
    for k, v in sorted(pas.items(), key=lambda kv: -kv[1]):
        print(f"  {k:<14} {v:7.2f} ms")
    if r.get('lost') or r.get('outstanding'):
        print(f"  note: {r.get('lost', 0)} lost, {r.get('outstanding', 0)} landing")
PY
