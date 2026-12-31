# src/veg/pt — ProcThreeTree (TreeGen) vegetation adapter

Render-side adapter that turns STRAND config into vegetation assets grown by the
pinned `threejs-tree-gen` package (ProcThreeTree, MIT,
`github:SamG-Coder/ProcThreeTree#e460832d74cbdedc6fceb0bc0d0bb25e31c115d1`).
Shared by all species; the oak is the first consumer (PT.1–PT.5), a bush proves
genericity in PT.6.

- `ptRecipe.ts` — pure data: (worldSeed, variant, species, heightM) → recipe.
  Seed from `core/rng` (purpose `'pt'`); no three.js, Node-testable.
- `ptBuild.ts` — main-thread client: spawns `src/workers/pt.worker.ts`, rebuilds
  `THREE.BufferGeometry` per LOD (wood + leaf) from transferred typed arrays.
  Wire types `PtWire*` are the contract with the worker.
- `ptMaterials.ts` — the shared TSL materials. PT.1: plain lit (albedo + leaf
  alpha test). PT.2 adds bark normal/ORM, translucency and TSL wind here.
- `threejs-tree-gen.d.ts` — minimal ambient types (the package ships none).

Tests: none in-tree yet; the build path is exercised by the pt lab page
(`ptlab.html`, `src/lab/pt/`) and the Node probes in `tools/pt/`.
