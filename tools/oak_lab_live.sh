#!/usr/bin/env bash
# oak_lab_live.sh - OAK3-N14: build the lab ONCE on the 3060, drive its live sliders, publish the
# 5-frame strips to /var/www/strand/review/oak1/<tag>_<slider>_<i>.png. All heavy work is remote.
# Usage: tools/oak_lab_live.sh <tag> [extra query, e.g. density=1&seed=1]
set -euo pipefail
cd "$(dirname "$0")/.."
TAG="${1:?usage: tools/oak_lab_live.sh <tag> [query] [--only slider]}"; shift
ONLY=""; QUERY=""
for a in "$@"; do case "$a" in --only) NEXT=only ;; --fade|--manual|--walk|--paths|--nopop|--nopopfull|--fly|--edges|--slowstrip|--l7|--cov|--covoff|--force|--zoom|--season|--probe) ;; *) [ "${NEXT:-}" = only ] && { ONLY="$a"; NEXT=""; } || QUERY="$a" ;; esac; done
[ -z "$QUERY" ] && QUERY='density=1&seed=1'
ONLYARG=""; [ -n "$ONLY" ] && ONLYARG="--only $ONLY"
for a in "$@"; do case "$a" in --fade|--manual|--walk|--paths|--nopop|--nopopfull|--fly|--edges|--slowstrip|--l7|--cov|--covoff|--force|--zoom|--season|--probe) ONLYARG="$ONLYARG $a" ;; esac; done
HOST=user@gpu-box.local
R=strand-oaklab
SSH=(-o BatchMode=yes -o ConnectTimeout=8)
ssh "${SSH[@]}" "$HOST" "mkdir -p ~/$R/lib && cd ~/$R && { [ -e node_modules ] || ln -s ~/strand-bench-rf/node_modules node_modules; }"
rsync -a --delete src/ "$HOST:$R/src/"
rsync -a package.json tsconfig.json treelab.html vite.treelab.config.ts "$HOST:$R/"
rsync -a bench/remote/treelab_live.mjs bench/remote/treelab_shots.mjs bench/remote/chrome-flags.mjs "$HOST:$R/"
rsync -a bench/remote/lib/ "$HOST:$R/lib/"
ssh "${SSH[@]}" "$HOST" "set -o pipefail; cd ~/$R && nice npx vite build -c vite.treelab.config.ts --logLevel error 2>&1 | tail -5 && rm -rf shots/$TAG && flock ~/strand-golden.lock timeout 180 node treelab_live.mjs shots/$TAG \"$QUERY\" $ONLYARG"
REV=/var/www/strand/review/oak1
mkdir -p "$REV"
TMP="$(mktemp -d /var/tmp/strand/oaklive.XXXX)"
trap 'rm -rf "$TMP"' EXIT
rsync -a "$HOST:$R/shots/$TAG/" "$TMP/"
for f in "$TMP"/*.png; do cp "$f" "$REV/${TAG}_$(basename "$f")"; done
chmod a+r "$REV"/*.png
ls "$REV" | grep "^${TAG}_"
