#!/usr/bin/env bash
# aer_ring_probe.sh - R2: which real term draws the CIRCLES around the camera at cam aer1?
#
# Purpose: the user's fly-cam plate (aer1, 174.6 m, pitch -38 deg) shows two ring-shaped
#   boundaries on the ground - an inner arc and a wider disc rim - and every candidate term
#   is a fixed radius around the EYE (clump cards 12-22/40-50 m, ground shell 12-16/70-82 m,
#   blade dissolve 75-100 m, stand-in 75-100 m). The only honest attribution is one kill arm
#   per boot on the SAME cam: whichever arm flattens a ring's step owns that ring.
# usage: bash tools/aer_ring_probe.sh 'rk=CARDS' 'rk=STANDIN' ...   (each arm runs on real=1)
# Output: bench/golden/ring_<arm>/aer1.png per arm (kept, unlike fix2_probe's c1 probes) and
#   one line per arm with the plate's stats on the whole frame.
# Invariants: no build here (run `bash tools/rf.sh build` first); ONE cam per run and one run
#   at a time (the 3060 is shared); never pkill chrome.
# How to change safely: add arms, never cams. Read the result as a per-plate DIFF and a
#   vertical luminance profile down one column - a row-histogram "ring finder" cannot see a
#   ring on a slope (the arcs are curved), so it was tried and dropped. Two arms pay their
#   way: `rk=CARDS` removes the card mesh AND the parallax shell (one flag arms both,
#   app/groundArms.ts), and `rk=CARDS&gShell=1` compiles the shell WITHOUT the cards, which
#   is how you tell the card mesh from the ground shell. Measured at aer1 down col 1000,
#   rows 320-560 (inside the band): shipped 22-39, `rk=CARDS` 55-62, `rk=CARDS&gShell=1` in
#   between - so the shell's atlas-mean repaint is the darkener, and gating it by uAir
#   (shaders/ground/groundShell.glsl) lifted those rows to 29-56. The card mesh's own
#   shading (grassCard.frag pull 0.6 -> 0.85) and the hand-over ramp width (fullM 22 -> 34)
#   each moved the whole plate under 1 code: the mesh is not the ring.
set -uo pipefail
cd "$(dirname "$0")/.."
for q in "$@"; do
  label="ring_${q//[=&]/_}"
  node tools/golden.mjs --label "$label" --cams tools/aer1_cam.json --query "&real=1&$q" \
    --noBuild --remoteDist --noRetry 2>&1 | tail -1
  f=bench/golden/$label/aer1.png
  [ -f "$f" ] && printf '   %-20s %s\n' "$q" "$(nice -n 10 python3 tools/plate_stats.py "$f" 0,0,1920,810 | tail -1)" \
              || printf '   %-20s NO PLATE\n' "$q"
done
