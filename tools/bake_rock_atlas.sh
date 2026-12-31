#!/bin/bash
# bake_rock_atlas.sh <raw model dir> <4K map dir> <rock name> - rebakes one Poly Haven rock whose texture
# layout does not survive the triangle reduction (user 12-31: "its like stretching or skewing").
# Run after tools/fetch_models.mjs. <raw model dir> holds <name>_1k_geom.gltf (fetch_models writes it);
# <4K map dir> holds diff.jpg, nor_gl.jpg, arm.jpg of the same model. PYTHON = one with xatlas.
set -euo pipefail
W=$(mktemp -d); trap 'rm -r "$W"' EXIT
node tools/rock_atlas_reduce.mjs "$1/$3_1k_geom.gltf" "$W/mesh.json"
"${PYTHON:-python3}" tools/rock_atlas_bake.py "$W/mesh.json" "$2" "$W" "$3" 2048
node tools/rock_atlas_insert.mjs "$W/$3_geo.json" "$W" "$3"
