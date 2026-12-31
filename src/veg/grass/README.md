# src/veg/grass - PT.11 meadow LOD chain: TreeGen grass geometry

- `tuftGeo.ts`: `tuftGeometry(preset, seed, h)` = one TreeGen tuft (`grassGeometry(..., single=true)`, ~25-30 tris,
  root at origin, colour root->tip, uv = (phase, blade coordinate)); `patchGeometry(...)` = a size x size m patch of
  tufts (+ optional forbs) for the G2 meadow-patch impostor bake (uv forced to 0.5,0.5: the bake reads vertex colour).
- TreeGen's grass module is reached through the vite alias `treegen-grass` (vite.config.ts; the package exports map
  lists only src/index.js). Types: src/veg/pt/threejs-tree-gen.d.ts.
- Tests: tuftGeo.test.ts (tri budget, determinism, patch bounds). Playbook: ~/.strand-team/playbook_PT11_meadow.md.
