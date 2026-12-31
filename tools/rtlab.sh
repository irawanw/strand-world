#!/usr/bin/env bash
# rtlab.sh - one rtlab round on the 3060 (playbook §4.5). Builds the lab from THIS tree
# on the 3060 (no browser here), runs ONE arm under the golden flock, and pulls back the
# JSON + PNG. Raw output stays in ~/strand-rtlab/out/ on the 3060.
# Usage: tools/rtlab.sh <tag> "<query>"   e.g. tools/rtlab.sh r1_a 'n=30000&s=0.67&cam=poc_oak'
set -euo pipefail
cd "$(dirname "$0")/.."
TAG="${1:?usage: tools/rtlab.sh TAG QUERY}"
QUERY="${2:-n=30000&s=0.67&cam=poc_oak}"
HOST=user@gpu-box.local
R=strand-rtlab
SSH=(-o BatchMode=yes -o ConnectTimeout=8)

ssh "${SSH[@]}" "$HOST" "mkdir -p ~/$R/lib && cd ~/$R && { [ -e node_modules ] || ln -s ~/strand-bench-rf/node_modules node_modules; }"
rsync -a --delete src/ "$HOST:$R/src/"
rsync -a package.json tsconfig.json rtlab.html vite.rtlab.config.ts "$HOST:$R/"
rsync -a bench/remote/rtlab_run.mjs bench/remote/chrome-flags.mjs "$HOST:$R/"
rsync -a bench/remote/lib/ "$HOST:$R/lib/"
ssh "${SSH[@]}" "$HOST" "set -o pipefail; cd ~/$R && nice npx vite build -c vite.rtlab.config.ts --logLevel error 2>&1 | tail -5 && mkdir -p out && flock ~/strand-golden.lock timeout 300 node rtlab_run.mjs out/$TAG.json out/$TAG.png '$QUERY'"

REV=/var/www/strand/review/rt/r1
mkdir -p "$REV"
TMP="$(mktemp -d /var/tmp/strand/rtlab.XXXX)"
trap 'rm -rf "$TMP"' EXIT
rsync -a "$HOST:$R/out/$TAG.json" "$HOST:$R/out/$TAG.png" "$TMP/" 2>/dev/null || true
[ -f "$TMP/$TAG.png" ] && { cp "$TMP/$TAG.png" "$REV/${TAG}.png"; chmod a+r "$REV/${TAG}.png"; }
echo "result: $TMP/$TAG.json"
python3 - "$TMP/$TAG.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
keys = ('error', 'N', 'S', 'nodeCount', 'buildMs', 'gpu', 'raysPerS', 'fps', 'mem')
print(json.dumps({k: d.get(k) for k in keys}))
PY
