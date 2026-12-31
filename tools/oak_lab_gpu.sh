#!/usr/bin/env bash
# oak_lab_gpu.sh - the oak lab's measured cost per view, on the 3060 (OAK1-L7 line).
# Builds treelab.html from THIS tree on the 3060 and runs bench/remote/treelab_gpu.mjs there:
# GPU milliseconds (EXT_disjoint_timer_query_webgl2) and submitted triangles for the views
# you name. Nothing heavy runs on this box, and the raw output stays on the 3060.
# Usage: tools/oak_lab_gpu.sh [views] [frames] [extra query]     (default leaf,trunkUp,full 150)
set -euo pipefail
cd "$(dirname "$0")/.."
VIEWS="${1:-leaf,trunkUp,full}"; FRAMES="${2:-150}"; QUERY="${3:-}"
HOST=user@gpu-box.local
R=strand-oaklab
SSH=(-o BatchMode=yes -o ConnectTimeout=8)
ssh "${SSH[@]}" "$HOST" "mkdir -p ~/$R/lib && cd ~/$R && { [ -e node_modules ] || ln -s ~/strand-bench-rf/node_modules node_modules; }"
rsync -a --delete src/ "$HOST:$R/src/"
rsync -a package.json tsconfig.json treelab.html vite.treelab.config.ts "$HOST:$R/"
rsync -a bench/remote/treelab_shots.mjs bench/remote/treelab_gpu.mjs bench/remote/chrome-flags.mjs "$HOST:$R/"
rsync -a bench/remote/lib/ "$HOST:$R/lib/"
rsync -a bench/remote/lib/ "$HOST:$R/lib/"
ssh "${SSH[@]}" "$HOST" "set -o pipefail; cd ~/$R && nice npx vite build -c vite.treelab.config.ts --logLevel error 2>&1 | tail -3 && flock ~/strand-golden.lock timeout 240 node treelab_gpu.mjs --views '$VIEWS' --frames '$FRAMES' --query '$QUERY'"
