# world/habitat - the one habitat model

`docs/G13_HABITAT.md` 3 says the ground's living cover has to stop being four
separate rule sets that drift. This folder is the model they all read. It is
**pure data**: no three.js, no DOM, no clock, so the bake workers, the Node gate
tools (`tools/trail_path.mjs`, `tools/hab_plot.mjs`) and the unit tests all run
it exactly as the browser does.

Nothing here decides what dirt or a daisy *is*. It answers spatial questions -
"how far into the path", "how sheltered", "how close to that rock" - and every
reader multiplies its own thing by the answer.

## Files

| File | What it owns |
|---|---|
| `band.ts` | `bandScore` - the trapezoid ramp (lo, lo+soft, hi-soft, hi). Moved out of `flowerField.ts` verbatim in H1 and re-exported there, so the flower field and every new layer use one ramp. |
| `record.ts` | `HabitatRecord` (moisture, dryness, slope, curvature, height, gx/gz + the four co-location distances) and `colocateGain`. `TerrainFields` is what a `FlowerCell` already was, so the field reads the record without a copy. A rule whose index is not built reads `NO_COLOCATION` = gain exactly 1. |
| `habitat.ts` | `habitatAt` - the record through up to six optional bands plus the sun term. Multiplies only the bands present, so a layer that names two bands pays nothing for the other four. |
| `composition.ts` | The vocabulary a composition is written in: `HabitatLayer`, `TrailRules`, `RockSkirtRules`, `GrassStructure`, `DriftPatchRules`, `HabitatComposition`, plus `habitatScore`, `applyGrassOverride` and `validateComposition` (`GrassStructure` is read by `config/habitat/grassBridge.ts`, which is the only file allowed to turn it into grass tuning - this folder stays pure data). `SpeciesComposition extends DriftPatchRules` so a species and a layer cannot mean different things by one word. |
| `trail.ts` | The worn path (H2): a **polyline** in, two 0..1 influences out. `trailInfluence(shape, x, z) -> { core, edge }`, with `trailGrassMul`, `trailForbMul`, `trailReachM`, `trailBBox`. |

## Data layouts

A `TrailShape` is `{ points: number[], widthMinM, widthMaxM, wobbleM, edgeM,
seed }` - `points` is flat world metres `[x0,z0, x1,z1, ...]`, never a local or
texture space, because the same array goes to the GPU as `uTrailSeg` and to the
CPU scatter verbatim. `trailDistanceM` returns the distance and the owning
segment index; `trailInfluence` is the only function a reader should call.

`core` falls 1 -> 0 across the walked half width (wobbled by `wobbleM`), `edge`
falls 1 -> 0 across `half + edgeM`. Outside `trailReachM` the answer is exactly
`{ core: 0, edge: 0 }`, which is the identity for every consumer.

## Tests

`trail.test.ts` pins the geometry (the distance to a vertex, a segment and past
the end points), the influence ramp, the reach, the wobble bound, the null
shape, and that no composition in `src/config/habitat/compositions/` has more
points than the shader's `TRAIL_MAX`. The compositions themselves are checked by
`src/config/habitat/compositions.test.ts` (slots exist, bands ordered, numbers
finite).

## How to change safely

* No numeric literal except 0, 1, 0.5 (docs/G13_HABITAT.md 3b). A number that
  shapes the look belongs in a composition, and `TUNING.md` must point at it.
* A new influence must be **0 when absent** and must be a multiplier of 1 at 0,
  or the shipped world moves and the golden gate fails.
* The GPU has a twin of the influence (`src/shaders/lib/trail.glsl`). It wobbles
  the width with the ground's own `ragged()` noise, this file with `rngStream`.
  Both are deterministic, both stay inside `wobbleM`, and the two borders differ
  by at most half the wobble - that is deliberate and documented in both headers
  rather than one noise function written twice.
* The reach (`half + edge`) must stay the largest thing any reader asks about,
  or a reader will thin grass where the shader still paints sward.
