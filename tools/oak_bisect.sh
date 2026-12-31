#!/usr/bin/env bash
# oak_bisect.sh - SC2e (planner 09:28): "render trunk2m with ONE toggle at a time and post the luma
# step at that ring for each". Shoots the trunk2m gate crop per variant and measures the row-to-row luma
# step on the trunk CENTRE COLUMN only (--cols 0.47 0.53): the edge the planner points at is CURVED, so
# a wide column band averages the step away - that is why the SC2e metric read 1.2 on a visible line.
# Every query carries sc=mesh: without it the page stages the HERO tree and none of these toggles
# touches it - the first sweep of this table came out byte-identical for exactly that reason.
set -uo pipefail
cd "$(dirname "$0")/.."
P="${1:-bis}"
# name|query  (the shipped state is the first row; every later row differs by exactly one toggle)
VARIANTS=(
  "base|sc=mesh"
  "raw|sc=mesh&bark=raw"
  "nohex|sc=mesh&hex=0"
  "nomacro|sc=mesh&macro=0"
  "noswell|sc=mesh&swell=0"
  "nonormal|sc=mesh&normal=0"
  "noflare|sc=mesh&flare=0"
  "nomid|sc=mesh&mid=0"
  "noshadow|sc=mesh&shadow=0"
  "hour13|sc=mesh&t=13"
)
for v in "${VARIANTS[@]}"; do
  n="${v%%|*}"; q="${v#*|}"
  echo "== $n  [?view=trunk2m${q:+&}$q]"
  if [ -n "$q" ]; then tools/oak_lab_shots.sh "${P}_${n}" --only trunk2m "$q" >/dev/null 2>&1 || { echo "  shot FAILED"; continue; }
  else tools/oak_lab_shots.sh "${P}_${n}" --only trunk2m >/dev/null 2>&1 || { echo "  shot FAILED"; continue; } fi
  python3 tools/oak_line_check.py "/var/www/strand/review/oak1/${P}_${n}_trunk2m.png" --cols 0.47 0.53 2>&1 | head -1 | sed 's/^/  /'
done
