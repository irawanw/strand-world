# src/world

Pure data world model. **No three.js imports** — everything must run in Node
(vitest) and in module workers.

Layout (built modules and the planned ones after them):

| Module | Role |
|---|---|
| `height/` | `H(x,z)` single source of truth (+`macroAt`, the same model minus the detail octave); mid-freq ridged fBm, erosion filter, channel carving. `height/cuts.ts` is the R2 rule: the field is sampled in three FIXED cuts (an octave survives a cut when its wavelength >= `midCutM` / `lowCutM`), each a pure function of `(x, z)`, so lattices sharing a border vertex compute the identical float and the camera only blends them (the shader twin is `shaders/lib/cuts.glsl`). `height/strata.ts` is the PT2 terrace modifier **ported from ProceduralTerrains (MIT, sha pinned in `THIRD_PARTY_NOTICES.md`)**, masked by slope × area and faded by `fitAmp(width, minCells, stepEff)`; `strataCoord` adds the analytic bed dip / strike wobble / riser slide that the shader reproduces from world position. Tested in `strata.test.ts` (bit-identical where the area noise is closed, the (0.5+dipWave)-bench bound, the LOD rule, monotone riser slide, seams, bake cost) and `cuts.test.ts` (cut 0 IS the walk surface, cuts only remove octaves, the blend nesting, monotone roughness) |
| `noise/` | seeded simplex 2D/3D + analytic derivatives, fBm, ridged, domain warp |
| `macro/` | 1024² macro field (`macroMap.ts`): bakes `macroAt` onto a 16 m grid + Catmull-Rom sampler; erosion/flow read that grid |
| `dem/` | `demMap.ts` (T1-DEM): the baked REAL elevation window. Decodes the SDEM v1 grid `tools/bake_dem.mjs` writes (64-byte header + Int16 metres, north-west texel first), derives the cut mips (level k is a 2×2 box average, so the R2 cut filter on real data is a WIDER KERNEL, not fewer octaves), rebuilds the sea floor with a chamfer distance-to-coast transform (the file clamps offshore texels to the coast), and answers `sampleM / depthM / outsideM / weight` per cut. `height/createField.ts` is the single `(seed, dem) → HeightV1` factory every consumer uses, so the walk surface, the chunk lattices and the bakes cannot disagree (R1) |
| `rivers/` | flow accumulation, river splines, lakes |
| `biomes/` | biome/moisture/temperature fields |
| `scatter/` | deterministic per-cell jittered Poisson lists |
| `wind.ts` | `WindV1`: the one global wind field (PW3) — seeded gust noise advected downwind at the mean speed; `windAt(x, z, t)` → velocity/gust. GPU twin in `../shaders/lib/wind.glsl` |
| `cloudNoise.ts` | `bakeCloudField(seed, size)`: the PW4 cloud field — one deterministic, exactly-tiling RGBA8 sheet whose four channels are scale bands (R coarse weather … A decorrelated detail); `sampleCloudBand()` is the wrapping bilinear sampler and the CPU twin of the shader's fetch |
| `version.ts` | `WORLD_VERSION` — bump on any height-model change (invalidates caches) |

Invariants: deterministic from `(seed, coords)`; tile-seam free (every term a
function of world x,z); all randomness via `core/rng`. Seams and ranges are
unit-tested: `wind.test.ts` pins the heading hand values, the gust bounds, the
4 km mean-speed invariant, the downwind-advection identity and three seeded
regression values; `cloudNoise.test.ts` pins determinism, the per-band ranges, the
tiling (a seam step costs no more than an interior one), the band-scale ordering,
the A/B decorrelation and four texels of the seed-7 bake.
