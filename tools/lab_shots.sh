#!/usr/bin/env bash
# lab_shots.sh - the one command for a plant look round. Builds lab.html from this tree on
# the 3060 (about 10 s), shoots every fixed view from src/lab/labViews.ts, and writes the
# plates to bench/golden/lab_latest/ and the photo-vs-ours sheets to bench/review/.
# There are no cameras to set. Usage: tools/lab_shots.sh
# Dandelion: STRAND_LAB_QUERY=plant=dandelion tools/lab_shots.sh (sheets bench/review/dand_*_vs_ref.png)
# Poppy:    STRAND_LAB_QUERY=plant=poppy tools/lab_shots.sh (sheets bench/review/pop_*_vs_ref.png)
set -euo pipefail
cd "$(dirname "$0")/.."
HOST=user@gpu-box.local
R=strand-knob
# a full disk ruins the render and inflates fps: df before every shoot (TOOL TRAP 2)
source tools/g12_guard.sh
disk

rsync -a --delete src/ "$HOST:$R/src/"
rsync -a lab.html vite.lab.config.ts "$HOST:$R/"
rsync -a bench/remote/lab_shots.mjs "$HOST:$R/lab_shots.mjs"
ssh "$HOST" "set -o pipefail; cd ~/$R && nice npx vite build -c vite.lab.config.ts --logLevel error 2>&1 | tail -5; rm -rf labshots; flock ~/strand-golden.lock timeout 90 node lab_shots.mjs labshots \"${STRAND_LAB_QUERY:-}\""
OUT=bench/golden/lab_latest
mkdir -p "$OUT"
rsync -a "$HOST:$R/labshots/" "$OUT/"
case "${STRAND_LAB_QUERY:-}" in *plant=dandelion*) P=dandelion ;; *plant=yarrow*) P=yarrow ;; *plant=poppy*) P=poppy ;; *) P=daisy ;; esac
python3 tools/lab_sheets.py "$OUT" bench/review "$P"
