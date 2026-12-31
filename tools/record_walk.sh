#!/usr/bin/env bash
# record_walk.sh - record a frame-exact clip of the game on the 3060 and publish it.
#   tools/record_walk.sh '<game url>' [secs=120] [extra record_walk.mjs args...]
# e.g. tools/record_walk.sh 'https://strand.example.com/preview/?debug=1&seed=7&real=1&cam=...' 120 --crouch 1
# The clip renders on the 3060 (raw stays in /var/tmp/strand/rec there); the mp4 is copied
# to /var/www/strand/review/rec/ -> https://strand.example.com/review/rec/<name>.mp4
set -euo pipefail
URL="${1:?url}"; SECS="${2:-120}"; shift $(( $# >= 2 ? 2 : 1 ))
HOST=user@gpu-box.local
NAME="walk_$(date +%m%d_%H%M%S)"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
rsync -a "$HERE/bench/remote/record_walk.mjs" "$HOST:strand-pv/record_walk.mjs"
rsync -a "$HERE/bench/remote/lib/" "$HOST:strand-pv/lib/"
ssh "$HOST" "cd ~/strand-pv && nice -n 5 node record_walk.mjs --url '$URL' --secs $SECS --out /var/tmp/strand/rec/$NAME.mp4 $*"
mkdir -p /var/www/strand/review/rec
scp -q "$HOST:/var/tmp/strand/rec/$NAME.mp4" "/var/www/strand/review/rec/$NAME.mp4"
echo "https://strand.example.com/review/rec/$NAME.mp4"
