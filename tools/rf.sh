#!/usr/bin/env bash
# rf.sh - run the HEAVY Node jobs on the 3060 box (user 11-06 20:49/20:50: this
# machine runs no bench, no Chrome, no heavy Node; the 3060 does).
#
# Purpose: ship the source tree to ~/strand-bench-rf on user@gpu-box.local
# (node_modules there is a symlink to ~/strand-bench/node_modules) and run the
# job there over ssh.
#
# Modes:
#   rf.sh check   tsc --noEmit + eslint + vitest on the box. The two cheap
#                 gates stay local and are NOT part of this script:
#                 `node tools/glsl_check.mjs --quiet && node tools/structure_check.mjs`
#                 (they need .git, which we never ship - 2 GB).
#   rf.sh build   vite build on the box, then stage dist/ into
#                 ~/strand-bench/dist holding the golden flock, so
#                 `node tools/golden.mjs --label X --noBuild --remoteDist`
#                 renders it without shipping a local build.
#   rf.sh run [flower_map flags]  run tools/flower_map.mjs (the composition
#                 map, docs/G10_FLOWERS.md) on the box and copy its PNGs back
#                 into shots/ here for review. Pure Node: no browser, no GPU.
#   rf.sh trail [trail_path flags] lay and measure the trail polyline
#                 (tools/trail_path.mjs, docs/G13_HABITAT.md 4 H2) on the box:
#                 it reads the REAL height field, so the numbers it prints are
#                 the numbers the bake will see. No PNG, nothing copied back.
#
# Invariants: nothing large leaves this box - node_modules, dist, shots, bench
# (except bench/remote/lib, which tools/*.mjs import), .git, assets/raw,
# reference and ref are never shipped (the box disk is 91 % full). Every write
# into ~/strand-bench goes through the flock file the golden runner holds.
#
# How to change safely: keep the ship list in sync with what tsc/eslint/vitest/
# vite read; a new top-level config file must be added to `ship`.
set -euo pipefail
HOST=user@gpu-box.local
R=/home/user/strand-bench-rf
BENCH=/home/user/strand-bench
LOCK=/home/user/strand-golden.lock
SSH=(-o BatchMode=yes -o ConnectTimeout=8)
cd "$(dirname "$0")/.."

ship() {
  ssh "${SSH[@]}" "$HOST" "mkdir -p $R"
  rsync -a package.json package-lock.json tsconfig.json vite.config.ts \
    eslint.config.mjs index.html "$HOST:$R/"
  rsync -a src tools docs vendor public "$HOST:$R/"
  # assets/dem (2.1 MB) is the baked DEM four world tests read; assets/raw
  # (938 MB) stays home. The mkdir is the receiver's, this rsync has no --mkpath.
  ssh "${SSH[@]}" "$HOST" "mkdir -p $R/assets/dem"
  rsync -a assets/dem/ "$HOST:$R/assets/dem/"
  rsync -aR bench/remote/lib "$HOST:$R/"
}

case "${1:-}" in
  check)
    ship
    ssh "${SSH[@]}" "$HOST" "cd $R && nice -n 10 npx tsc --noEmit"
    # the runner's own scripts live at the root of this worktree (golden.mjs,
    # cams.json, chrome-flags.mjs - tools/golden.mjs REMOTE defaults here), so
    # lint the repo paths instead of the whole dir.
    ssh "${SSH[@]}" "$HOST" "cd $R && nice -n 10 npx eslint src tools bench/remote/lib vite.config.ts"
    # The box is shared (another user's Chrome) and vitest runs 61 workers on
    # it, so wall-clock budgets double: src/core/perfBudget.testUtil.ts reads
    # STRAND_TEST_MS_SCALE. Correctness assertions are unaffected.
    ssh "${SSH[@]}" "$HOST" "cd $R && STRAND_TEST_MS_SCALE=2 nice -n 10 npx vitest run"
    ;;
  build)
    ship
    # the golden runner renders from THIS dir (tools/golden.mjs REMOTE =
    # ~/strand-bench-rf), so the lock covers the build itself: vite writes
    # dist_tmp and the swap is atomic, and no render ever reads a half build.
    ssh "${SSH[@]}" "$HOST" "cd $R && flock $LOCK -c \
      'nice -n 10 npx vite build --logLevel warn --outDir dist_tmp \
         && rm -rf dist && mv dist_tmp dist'"
    ;;
  run)
    shift
    ship
    ssh "${SSH[@]}" "$HOST" "cd $R && nice -n 10 node tools/flower_map.mjs $*"
    rsync -a "$HOST:$R/shots/" shots/
    ;;
  trail)
    shift
    ship
    ssh "${SSH[@]}" "$HOST" "cd $R && nice -n 10 node tools/trail_path.mjs $*"
    ;;
  *) echo "usage: rf.sh check|build|run [flower_map flags]|trail [trail_path flags]" >&2; exit 2 ;;
esac
