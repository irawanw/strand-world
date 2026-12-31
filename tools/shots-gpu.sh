#!/usr/bin/env bash
# shots-gpu.sh - run tools/shots.mjs on ONE real GPU instead of SwiftShader.
# Purpose: SwiftShader needs minutes per pose (a full matrix ~30-60 min); a 3090
# renders the same poses in seconds.
# How: a user+mount namespace (unshare -Urm, no sudo) bind-mounts /dev/null over
# every /dev/nvidiaN except the chosen one, so Chrome's Vulkan driver can only
# open that GPU - GPUs rented to others are never touched, not even enumerated.
# Usage: STRAND_POSE_ONLY=sea_shore,shore_fly tools/shots-gpu.sh   (first idle unrented GPU)
#        STRAND_SHOT_GPU=2 STRAND_POSE_ONLY=veg_walk tools/shots-gpu.sh
# Shoot only the poses for the task at hand: without STRAND_POSE_ONLY it refuses
# (the full matrix is ~56 png); STRAND_FULL=1 overrides on the planner's say-so.
# Safety: refuses (falls back to SwiftShader) if the chosen GPU already holds
# more than 1 GB, i.e. someone else is on it. Build dist/ first (vite build).
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${STRAND_POSE_ONLY:-}" ] && [ "${STRAND_FULL:-}" != 1 ]; then
  echo "shots-gpu: set STRAND_POSE_ONLY=<poses for this task> (full matrix needs STRAND_FULL=1)" >&2
  exit 2
fi
# Never a rented card: every GPU named in a Vast contract container's
# NVIDIA_VISIBLE_DEVICES (running OR stopped - a stopped contract still owns its
# GPU) is skipped, then the first idle card (< 1 GB used) wins. 10-31: GPU 1 was
# rented while this script still defaulted to it.
rented=$(for c in $(docker ps -aq --filter name=C. 2>/dev/null); do
  docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$c" | sed -n 's/^NVIDIA_VISIBLE_DEVICES=//p'
done | tr ',' '\n' | sort -u)
G="${STRAND_SHOT_GPU:-}"
if [ -z "$G" ]; then
  while IFS=', ' read -r idx mem; do
    if ! grep -qx "$idx" <<<"$rented" && [ "$mem" -lt 1024 ]; then G=$idx; break; fi
  done < <(nvidia-smi --query-gpu=index,memory.used --format=csv,noheader,nounits)
fi
if [ -n "$G" ] && grep -qx "$G" <<<"$rented"; then
  echo "GPU $G is in a Vast contract - refusing it" >&2; G=""
fi
used=$( [ -n "$G" ] && nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits -i "$G" 2>/dev/null || echo 99999)
if [ "${used// /}" -gt 1024 ]; then
  echo "GPU $G busy (${used} MiB) - falling back to SwiftShader" >&2
  exec node tools/shots.mjs "$@"
fi
echo "shots-gpu: GPU $G (rented: $(echo $rented | tr "\n" " "))" >&2
mask=""
for d in /dev/nvidia[0-9]*; do
  [ "$d" = "/dev/nvidia$G" ] || mask="$mask mount --bind /dev/null $d &&"
done
exec unshare -Urm sh -c "$mask STRAND_GPU=1 node tools/shots.mjs $*"
