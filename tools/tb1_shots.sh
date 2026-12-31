#!/usr/bin/env bash
# tb1_shots.sh - the TB1 hero shots (docs/arch/TB1_BRIEF.md) on the 3060.
# THE TRAP (planner 11-15 00:35, RP1): `cam=` needs SIX parts `x,z,y,yaw,pitch,
#   tHours` or parseCam() returns null and SILENTLY falls back to the default
#   aerial pose - no error. Every cam here is SIX parts; after the pull, CHECK
#   the HUD strip of every image differs per cam (tools/rp1_hud_montage.sh).
# How: ONE lod_probe boot per image against the staged dist (--dist serves the
#   rsynced build before /preview carries it); one Chrome at a time through the
#   box's golden flock; --secs 1 (a still, not a bench).
# Cams (slot = config/hero.ts: tree -1828,-4014 at ground 15.6; sun at tHours
#   8.40 is azimuth 110 deg E of N, elevation 32 deg, XZ toward-sun (0.94,0.34);
#   every cam sits uphill on the same shoulder, y = heightAt + 1.7 measured):
#   tree_eye  13 m uphill of the oak, eye 21.6, into the sun -> back-lit crown
#   tree_close 3 m south of the trunk, pitch +0.90 up      -> bark detail
#   bush_eye  5.3 m SW of bush #1, eye 20.8, pitch -0.20   -> twig+leaf detail
#   meadow    21 m uphill of the oak: oak + bushes + sea behind
#   pair_*    hero=0 vs hero=1 at ONE cam each (today | hero)
# Usage: nice -n 10 npx vite build --logLevel error && tools/tb1_shots.sh
# Output: /var/tmp/strand/tb1-shots/<name>.jpg + /var/tmp/strand/tb1_<name>.out
set -u
OUT=/var/tmp/strand/tb1-shots
mkdir -p "$OUT" /var/tmp/strand
TEYE='-1830.0,-4026.0,19.5,-2.9770,0.1200,8.40'
TCLOSE='-1828.5,-4017.0,17.9,-2.9765,0.9000,8.40'
BEYE='-1830.0,-4026.0,20.5,3.1416,-0.2500,8.40'
MEA='-1831.0,-4027.5,21.6,-2.9229,-0.0500,8.40'
# RUN=ash_ ONLY='tree_eye tree_close' let tb1_ash.sh reuse these cams for the
# ash_medium variant without renaming or re-shooting the eight.
run() { local name=$1; local url=$2;
  case " ${ONLY:-tree_eye tree_close bush_eye meadow pair_tree_today pair_tree_hero pair_bush_today pair_bush_hero} " in
    *" $1 "*) ;; *) return 0 ;;
  esac
  name="${RUN:-}$name"
  echo "== $name $(date +%H:%M:%S)"
  node tools/lod_probe.mjs --url "$url" --secs 1 --dist --stage . \
    --shotStart "$OUT/$name.jpg" > "/var/tmp/strand/tb1_$name.out" 2>&1 \
    || echo "FAIL $name"; }
Q='/?seed=7&debug=1&bench=1&real=1'
run tree_eye        "$Q&hero=1&cam=$TEYE"
run tree_close      "$Q&hero=1&cam=$TCLOSE"
run bush_eye        "$Q&hero=1&cam=$BEYE"
run meadow          "$Q&hero=1&cam=$MEA"
run pair_tree_today "$Q&hero=0&cam=$TEYE"
run pair_tree_hero  "$Q&hero=1&cam=$TEYE"
run pair_bush_today "$Q&hero=0&cam=$BEYE"
run pair_bush_hero  "$Q&hero=1&cam=$BEYE"
ls -la "$OUT"
