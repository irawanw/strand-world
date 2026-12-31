#!/usr/bin/env bash
# oak_lab_shots.sh - the one command for an oak lab round (docs/arch/OAK1_BRIEF.md).
# Builds treelab.html from THIS tree on the 3060, shoots every view of src/lab/tree/
# treeLabViews.ts at 1600x900 (no angles to find), and copies the plates to
# /var/www/strand/review/oak1/<tag>_<view>.png. Raw output stays on the 3060
# (~/strand-oaklab/shots/<tag>); nothing heavy runs on this box.
# Usage: tools/oak_lab_shots.sh <tag> [--pair] [--publish] [extra query, e.g. t=17]
#   --pair     also shoot each view with the crown hidden (<view>_noleaf.png, for oak_luma)
#   --publish  also put this build at https://strand.example.com/oaklab/treelab.html
#              (the URL the planner sends the user; lab only, the game is untouched)
set -euo pipefail
cd "$(dirname "$0")/.."
TAG="${1:?usage: tools/oak_lab_shots.sh <tag> [--pair] [--publish] [query]}"; shift
PAIR=""; PUBLISH=0; QUERY=""; ONLY=""; NEXT=""
for a in "$@"; do
  case "$a" in --pair) PAIR="--pair" ;; --publish) PUBLISH=1 ;; --only) NEXT=only ;; *) [ "${NEXT:-}" = only ] && { ONLY="$a"; NEXT=""; } || QUERY="$a" ;; esac
done
HOST=user@gpu-box.local
R=strand-oaklab
SSH=(-o BatchMode=yes -o ConnectTimeout=8)
ONLYARG=""; [ -n "$ONLY" ] && ONLYARG="--only $ONLY"
ssh "${SSH[@]}" "$HOST" "mkdir -p ~/$R/lib && cd ~/$R && { [ -e node_modules ] || ln -s ~/strand-bench-rf/node_modules node_modules; }"
rsync -a --delete src/ "$HOST:$R/src/"
rsync -a package.json tsconfig.json treelab.html vite.treelab.config.ts "$HOST:$R/"
rsync -a bench/remote/treelab_shots.mjs bench/remote/chrome-flags.mjs "$HOST:$R/"
rsync -a bench/remote/lib/ "$HOST:$R/lib/"
ssh "${SSH[@]}" "$HOST" "set -o pipefail; cd ~/$R && nice npx vite build -c vite.treelab.config.ts --logLevel error 2>&1 | tail -5 && rm -rf shots/$TAG && flock ~/strand-golden.lock timeout 150 node treelab_shots.mjs shots/$TAG \"$QUERY\" $PAIR $ONLYARG"
REV=/var/www/strand/review/oak1
mkdir -p "$REV"
TMP="$(mktemp -d /var/tmp/strand/oaklab.XXXX)"
trap 'rm -rf "$TMP"' EXIT
rsync -a "$HOST:$R/shots/$TAG/" "$TMP/"
for f in "$TMP"/*.png; do cp "$f" "$REV/${TAG}_$(basename "$f")"; done
chmod a+r "$REV"/*.png
ls "$REV" | grep "^${TAG}_"
if [ "$PUBLISH" = 1 ]; then
  rsync -a --delete "$HOST:$R/dist-treelab/" /var/www/strand/oaklab/
  chmod -R a+rX /var/www/strand/oaklab
  git rev-parse --short HEAD > /var/www/strand/oaklab/version.txt
  echo "published: https://strand.example.com/oaklab/treelab.html?view=full ($(cat /var/www/strand/oaklab/version.txt))"
fi
