/* realRows.ts - which material rows exist in the running mode.
 * Purpose: a row of config/materials.ts may be marked `rule.realOnly` (R3 CP3.1:
 * meadow_thatch, forest_litter, scree). Such a row is part of the REAL-mode rule set and
 * outside the live one. This module is the ONE place that decision is made, because two
 * callers must give the identical answer or the CPU splat and the GPU splat disagree:
 * world/materials/splat.ts `materialScore` multiplies its band product by it, and
 * world/materials/splatTable.ts writes it into `uMatPrefer`, the seventh rule table the
 * terrain program reads.
 * Inputs: a `MaterialDef` and the `SplatConfig` whose `preference` holds the tie-breaker.
 * Outputs: the preference multiplier, 0 for a row the mode excludes.
 * Invariants:
 *  - 0 (never a small number) is the exclusion: the rule loops on both sides drop a
 *    layer whose score is not strictly greater than the best so far, so a 0-score row can
 *    never win a layer slot, and with it excluded every other row's score, weight and
 *    tie-break is untouched - which is what makes the LIVE splat byte-identical to the
 *    eight-row table this row was added to;
 *  - the mode is read once per call through `realOn()`, which is armed at boot (and by
 *    `armReal` in a worker, which has no window) and never changes mid-life;
 *  - a row without the flag is unaffected, so deleting a real-only row is one line in
 *    config/materials.ts and a re-pack, with no change here.
 * How to change safely: if this ever grows a second axis (a per-biome or per-preset row
 * switch), keep it a MULTIPLIER on the score, never a filter on the table: the layer index
 * is the texture-array slice, so removing a row from the array would re-skin the world.
 * Then re-run splatTable.test.ts, which sweeps the real table with the mode armed off. */

import { realOn } from '../../config/realism';
import { MATERIALS_V1, type MatId, type MaterialDef } from '../../config/materials';
import type { SplatConfig } from '../../config/splatTypes';

/** Is this row outside the running mode? Read off the row first, so the eight live rows
 * pay one property read and never reach `realOn()`: the splat bake calls this per row per
 * texel and must not get slower because three rows were added to the table. */
export function rowExcluded(def: MaterialDef): boolean {
  return def.rule.realOnly !== undefined && !realOn();
}

/** The preference multiplier one row gets in this mode (see the header). */
export function rowPrefer(def: MaterialDef, cfg: SplatConfig): number {
  return rowExcluded(def) ? 0 : (cfg.preference[def.id] ?? 1);
}

/** The GROWING role of a texture-array layer index, i.e. the live id that owns what
 * grows there (`MaterialDef.role`, config/materialsTypes.ts).
 * Every PLACEMENT or DENSITY table in this project is keyed by the eight live ids
 * (`VEGETATION_LAYERS`, each scatter/grass/forb kind's `densityByLayer`, the moss
 * homes), so a read that starts from a SPLAT LAYER must translate first:
 * `cfg.densityByLayer[roleOf(layer)]`, `vegLayers.has(roleOf(layer))`.
 * Why this exists (planner review RL3.1): the three REAL-only rows replaced live
 * layers in the LOOK where they won, and every id-keyed placement read then saw an
 * unknown id and answered 0 - the pines, the boulder, the palms and the bushes at c1
 * disappeared in real mode. A ground change alters the look, never what grows.
 * The LOOK path (texture slice, tint, mean colour, rule band, preference) keeps
 * reading `id`; that split is the whole design.
 * Throws on an out-of-range layer: callers already indexed `MATERIALS_V1[layer]!`, so
 * a bad layer was always a bug, and silently growing nothing is worse than a crash. */
export function roleOf(layer: number): MatId {
  const def = MATERIALS_V1[layer];
  if (def === undefined) throw new RangeError(`roleOf: no material layer ${layer}`);
  return def.role;
}
