# render/ground - the PT.10d meadow mix

What lives here: `groundSystem.ts`, one System that fills the ground past the
100 m grass end with TreeGen meadow plants (scrubs, juniper, lupine, fireweed,
ferns, low flowers, heather, hazel) as impostor fields plus a small near-mesh
pool. Registered in `src/app/systems.ts` only when `?gp=1` (lab); each row's
`?<arm>=0` (e.g. `?gpL=0`) drops one species.

Data flow:
1. `config/habitat/compositions/groundCover.ts` - per species: TreeGen preset
   key (names live in `catalog/trees.ts`), habitat layer, lattice spacing,
   grouping (`patchScaleM`), density (`keepMax`), ring radius, near radius/cap,
   bake reference height.
2. `groundSystem` asks the pt worker (`pt.worker.ts` job `groundSites` ->
   `world/scatter/groundSites.ts`, which generalises `oakSites.ts`) for one
   256 m tile at a time inside the species ring (or just the near disc when the
   ring is 0). Tiles are cached and evicted when they leave the ring; the field
   is re-mounted only when the ring's tile set changes.
3. Each species with a far ring (`streamRadiusM > 0`) bakes its pack once at
   boot (after the oak bake) with `bakePtImpostor(..., { refH, kind, radiusMinM })`,
   from the same `buildPtAssets` LODs the near pool uses. Near-only rows skip
   the bake entirely.
4. Draw: `mountFieldImpostor` (packOverride + recordsOverride) with the
   species' own keep curve (`groundKeepAt`: full to 60 % of the ring, fading
   to 0 at the edge), and an instanced near pool of the lowest LOD inside
   `meshM` (nearest-first up to `cap`).

Tests: `src/world/scatter/groundSites.test.ts` (pure site rules).

Note (PT.10): the near pool is this folder's own code rather than `PtPool`,
because PT.10 must not edit `src/veg/pt/ptStand.ts`, where `PtPool` lives.
