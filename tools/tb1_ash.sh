#!/usr/bin/env bash
# tb1_ash.sh - TB1 "shoot ash_medium too, pick, write why": TEMPORARILY points
# heroAssets at ez-tree's ash_medium preset, builds, shoots tree_eye + tree_close
# with the TB1 cams (RUN=ash_ names them), then restores the oak build and
# rebuilds dist. Never commit the sed state.
# Usage: bash tools/tb1_ash.sh   (dist/ oak build must exist for the restore)
set -u
cd "$(dirname "$0")/.."
cp node_modules/@dgreenheck/ez-tree/src/lib/presets/ash_medium.json src/assets/hero/ash_medium.json
python3 - <<'EOF'
p = 'src/render/scatter/heroAssets.ts'
s = open(p).read()
s = s.replace("import oakMediumRaw from '../../assets/hero/oak_medium.json?raw';",
              "import oakMediumRaw from '../../assets/hero/oak_medium.json?raw';\nimport ashMediumRaw from '../../assets/hero/ash_medium.json?raw';")
s = s.replace("oakMediumRaw, 'hero_oak', TREE_SPECIES[2]!, // broadleaf: the oak preset's own species",
              "ashMediumRaw, 'hero_ash', TREE_SPECIES[0]!, // TEMP ash variant (tb1_ash.sh)")
open(p, 'w').write(s)
h = 'src/config/hero.ts'
c = open(h).read()
c = c.replace('treeShape: { lengthScale: 0.21, radiusScale: 0.34 }',
              'treeShape: { lengthScale: 0.165, radiusScale: 0.24 }')
open(h, 'w').write(c)
EOF
nice -n 10 npx vite build --logLevel error || { echo BUILD-FAIL; git checkout -- src/render/scatter/heroAssets.ts src/config/hero.ts; exit 1; }
RUN=ash_ ONLY='tree_eye tree_close' bash tools/tb1_shots.sh
git checkout -- src/render/scatter/heroAssets.ts src/config/hero.ts
rm -f src/assets/hero/ash_medium.json
nice -n 10 npx vite build --logLevel error && echo RESTORED-OAK-BUILD
