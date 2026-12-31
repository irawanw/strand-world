# `src/world/materials` — ground-material rules (pure data)

No three.js here: everything in this folder runs in Node, in a worker, and (as a
transcription) in a fragment shader. It answers one question — *which ground
materials should the terrain blend at this place, and how much of each* — and
holds the answer in a form both the CPU and the GPU can compute identically.

| File | What it is |
|---|---|
| `splat.ts` | The rule engine. `splatWeights(query)` / `splatPrimary(query)` / `splatInto(query, ids, weights)` (flat arrays, no allocation — the bake path) plus the exported primitives (`bandScore`, `forestMask`, `materialScore`) that the GLSL twin mirrors line for line. `queryAt(field, x, z)` derives the geometry half (slope, curvature) from a `HeightField` with `SPLAT_V1.sampleStepM`. |
| `splatTable.ts` | The same rules in their **encoded** form: `encodeSplatTable()` flattens `MATERIALS_V1[*].rule` into the per-layer uniform buffers `shaders/lib/splat.glsl` binds, and `bandFromTable` / `scoreFromTable` / `topFromTable` are the TS mirror of that arithmetic. The encoder is also the sanitiser: an open band side becomes softness 0 and an infinite height ceiling becomes `1e9` with softness 0, so no policy and no `Infinity` reaches the shader. |
| `fields.ts` | `MaterialFields`: `moistureAt(x, z)` and `forestAt(x, z, slopeDeg)`, both 0..1, pure functions of `(seed, x, z)`. This is the **contract** PV's tree/bush scatter reads too, so a tree and the leaf litter under it cannot disagree. `moistureAt` = weather fbm − rain shadow (raw height) − relief term (`relief.ts`, saturated at `moistureReliefSatM` m): a basin collects water, a crest reads dry. |
| `warp.ts` | Ragged material borders (PM3 / TERRAIN_GUIDE I4): `warpSlope` / `warpHeight` perturb the rule INPUT before thresholding so a border is a front, not a contour; `biomeShift` is the ~30 m colour drift. `warpQuery` is what `queryAt` applies. GLSL twins: `splatWarpS`/`splatWarpH` in `lib/splat.glsl`, `biomeShift` in `lib/ground.glsl`. |
| `relief.ts` | `MacroRelief(height, spacingM)`: a band-limited landform surface. Nodes at every multiple of `spacingM` (a global lattice, memoised), each one `heightAt(i*s, j*s, s)`, bilinear between them; `relief(x, z)` is the point minus the mean of the four nodes one spacing away on the axes. This is what makes a wet patch follow a valley instead of floating over the map as a noise blob, and it is shared by the bake and a CPU query so the two cannot drift. |
| `splat.glsl` lives in `src/shaders/lib/`, not here | The GPU half of `splat.ts`. Same file pair, same commit, always. |

## Data layouts

A query (`SplatQuery`) is `{ slopeDeg, heightM, moisture, curvature, forest }` in
the units the config table's bands are written in (degrees, metres, 0..1,
normalised Laplacian, 0..1). A result is at most `SPLAT_V1.topK` pairs of
`{ layer: index into MATERIALS_V1, weight }`, weights summing to 1, best first;
`splatInto` writes the same answer into `ids: Uint8Array` / `weights: Float32Array`
(one slot per layer, unused slots 0) so a worker can upload it as an RGBA8 splat
texture without allocating.

GPU uniform layout (8 layers): `uMatLo`/`uMatHi` (`vec4[8]`, x slope, y height,
z moisture, w curvature), `uMatSoftLo`/`uMatSoftHi` (`vec4[8]`),
`uMatForestMin`/`uMatForestSoft`/`uMatPrefer` (`float[8]`), `uSplatFloor`
(`float`). See `docs/ARCHITECTURE.md` "Splat rules (PM2)".

## Rules of the house

- A material's score is the **product** of its band memberships times its
  preference nudge: fail one band and you are out, whatever the others say.
- Ties break to the **lower layer index**, in both halves (`>` is strict).
- A point where every band scores 0 still gets one layer at weight 1 — the shader
  must never blend nothing.
- Band softness stays below half the narrowest band in `config/materials.ts`, or
  two neighbours overlap completely and the splat collapses to a flat average.
- A band's threshold is never applied to a raw field: `queryAt` and
  `groundShade()` both warp slope and height first (`warp.ts`), because a band on
  an unwarped field draws that field's contour — a straight rock line, a snow line
  at one exact height. The TRUE slope still drives the canopy cut.
- PM3 samples these rules live in the fragment shader: slope, height and curvature
  come from the node's own textures, `moisture` and `canopy` from the RG8 field
  texture `workers/fieldJob.ts` bakes out of `MaterialFields` (one bake per seed —
  AGENTS forbids a second GLSL implementation of the CPU noise).
- The canopy splits by what the bake can know: `canopyAt` is a function of `(x, z)`
  and is baked; the slope half (`forestSlopeCut`) is applied per pixel, because the
  canopy over a cliff is a property of the land, not of that pixel.

## Tests

- `splat.test.ts` — each band's shape, the product rule, tie order, the all-zero
  fallback, the `splatInto` path, the sea-floor/beach cases, determinism.
- `splatTable.test.ts` — the encoded table and its TS mirror reproduce the rule
  engine at sampled queries (this is what protects the GLSL twin).
- `fields.test.ts` — determinism, `[0,1]` range, treeline / beach / cliff cuts,
  rain-shadow direction, and the two numbers the splat depends on: the moisture field
  must move less than 0.01 per metre (a faster field draws a hard wet/dry line at
  walking height, which is why the relief term reads `relief.ts` and not raw height),
  and a hollow must read wetter than the crest beside it.
- Coverage lives in `splat.test.ts` as a sweep of the whole input domain: every corner
  the world can produce must find a material above the fallback floor.
