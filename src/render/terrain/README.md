# src/render/terrain

The CDLOD ground: the quadtree that decides which nodes a camera draws, the one
shared lattice they all draw, the per-node height/normal tiles streamed from the
terrain worker, the material (WebGL `ShaderMaterial` and the WebGPU TSL twin), and
the CPU replicas that prove what is drawn equals what is walked.

Every module here is a `render/` module: it may import three.js. The pure-data
half of the terrain (the height field itself) lives in `src/world/height/` and is
mirrored on the GPU by textures only - no GLSL re-implements the height noise.

| Module | Role |
|---|---|
| `quadtree.ts` | the traversal: which nodes to draw for a camera, pure data, no three.js; streaming-aware (a node whose tile is not resident yet is skipped, not faked) |
| `nodeGeometry.ts` | the ONE shared geometry every node draws: a unit 65x65 lattice (x,z in [0,1]) plus a skirt ring; heights are sampled in the vertex shader from the node's tile |
| `nodeCull.ts` | the frustum test one node must pass to draw; extracted so the invariant is unit-testable |
| `terrainNodeStore.ts` | the resident tiles: spawn, bake request, upload, drop; owns the `DataTexture` per node |
| `tileTexturePool.ts` | recycles tile textures instead of `new DataTexture`+`dispose()` on every eviction (kills the per-frame alloc churn) |
| `terrainSystem.ts` | the `System`: per frame traverse, request streaming, bind tiles, draw; publishes `info()` (nodes, tris, bake stats) |
| `terrainMaterial.ts` | per-node `ShaderMaterial` (shared program, per-node uniforms for origin/size/morph/height/normal); sources come from `src/shaders/terrain.*.glsl` |
| `terrainMaterialTsl.ts` | the WebGPU TSL twin (WG2a): same inputs, same per-node slots, so `terrainSystem` streams/draws either backend with no fork |
| `edgeBlend.ts` | how each drawn node edge must shade (own vs parent-step normal channel) so a coarser neighbour does not crease |
| `seamCheck.ts` | the acceptance metric for the ring crease: CPU recompute of the two sides of every shared edge |
| `aliasing.ts` | geometric aliasing of the lattice: proves the ridge sawtooth is bilinear sampling between lattice points, not a shading seam |
| `heightProbe.ts` | CPU replica of the GPU surface at one XZ point (P1.6b): the mesh you SEE equals the field you WALK on |
| `cutsUniform.ts` | the shared uniform values the view-detail slider moves (`CUTS_UNIFORM`), pointed at by terrain, grass and ground chunks |
| `terrainDiagnostics.ts` | measurements of what was actually drawn, read from the CPU copies of the uploaded tiles |

## The node lattice (`GRID_N`)

`GRID_N` (the node lattice, = `quadtree.GRID` = 65) is defined ONCE in
`src/shaders/lib/grid.glsl`, included at the top of `terrain.frag.glsl` (and in
`terrain.vert.glsl`); `terrainNormal.glsl` consumes it. Do NOT re-declare
`const float GRID_N` in a chunk - GLSL `#include` is unguarded text, so a second
definition in the same compilation unit is a redefinition error.

## How to change safely

- The lattice size is one number: change `quadtree.GRID` / `terrainSystem.GRID_N`
  and `lib/grid.glsl`'s `GRID_N` together; every lattice sample derives from it.
  `npm run check` (glsl_check) compiles every frag variant, so a lattice/include
  drift fails the gate, not the shot.
- A new per-node texture follows the `terrainNodeStore` + `tileTexturePool` path
  (spawn, request, upload, recycle); do not `new DataTexture` per node.
- Anything visible here goes through `npm run shots` and the real 3060 bench
  before it is marked done (see `AGENTS.md`), gated on `bench/` fps, not
  SwiftShader.
