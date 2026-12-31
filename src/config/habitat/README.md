# config/habitat - the numbers and the named things

`docs/G13_HABITAT.md` 3b is the rule this folder exists to obey: **composition is
DATA**. A layer's bands, a trail's width, a skirt's ring are config, not code, so
a look change is one line found through `docs/TUNING.md` with no read of the
system first. The code that reads them lives in `src/world/habitat/` (pure) and
`src/render/` (the GPU side).

## Files

| File | What it owns |
|---|---|
| `assets.ts` | `HABITAT_ASSETS_V1`: the **slot registry**. A composition layer names a SLOT (`swardGrass`, `trailDirt`, `trailPebble`, `rockCore`, ...) and the registry says what asset fills it: kind (`forb\|grass\|bush\|rock\|tree\|material`), the model id, a tint, a scale range. A layer never names a model, so an asset can be swapped without rewriting a composition. |
| `grassBridge.ts` | The one place a composition's `GrassStructure` meets the grass singleton: copies `GRASS_V1`, puts the tuft cell + `moistHeight` + `grassOverride` on top, and never mutates the base (pinned by `grassBridge.test.ts`). `habitatLab.ts habitatGrass()` is the reader. |
| `compositions/<name>.ts` | One composition per meadow type: the habitat layers (bands + slot + gain), the `trail`, the rock skirt, the grass structure, the forb drifts. Written against `HabitatComposition` and run through `validateComposition` by `compositions.test.ts`. |
| `labPlots.ts` | `HABITAT_LAB_V1`: the lab plots - centre x,z, the 10 m square, the fade ring, the eye height and pitch of each fixed view (`m1` low looking up, `m2` overlook, `m3` at the rocks, `top` straight down, `layers` false colour). `pitchRad` is **+up**, the same sign the pose parser uses. |

## How a composition reaches the world

`src/config/habitatLab.ts` is the arm (`?habitatLab=1&plot=<name>`, self-calling
at module load, exactly the `?flowerLab=1` pattern). It answers four questions:

* `habitatLabComposition()` - the loaded composition, or null off-lab.
* `habitatPlotWeight(x, z)` - the fade: 1 inside, 0 past the ring. **Exactly 1
  while unarmed**, so `x * habitatPlotWeight(...)` is bit-identical off-lab.
* `habitatSplatConfigAt(x, z)` - the splat rule table as it reads at one ground
  point: `SPLAT_V1` itself off-path, otherwise `SPLAT_V1` with `scoreAdd` set to
  the path's dirt and pebble bonuses. The CPU twin of `trailScoreBoost` in
  `src/shaders/lib/splat.glsl`; it allocates nothing per cell.
* `habitatTrailGrassMul` / `habitatTrailForbMul` - the sward and forb multipliers.

Readers: `render/grass/nearTile.ts` (near sward density), `render/grass/grassPatch.ts`
(the far patch atlas, per corner so whole patches fade), `render/veg/forbCells.ts`
(seed heads), `render/terrain/trailUniforms.ts` (the GPU uniforms), and the gate
tools in `tools/`.

## Invariants

* No numeric literal in `src/world/habitat/` except 0, 1, 0.5; every number that
  shapes the look is here instead, and `TUNING.md` has a row for it.
* A slot must exist in `HABITAT_ASSETS_V1` - `compositions.test.ts` loads every
  composition and checks that, that bands are ordered, and that every number is
  finite.
* A material row may carry `rule.trailGain` (how hard it wins the walked strip);
  that number belongs to the MATERIAL, the width and the feather belong to the
  composition.
* Off-lab everything above returns its identity, so the shipped world and the
  golden plates do not move.
