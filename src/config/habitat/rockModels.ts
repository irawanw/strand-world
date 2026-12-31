/* config/habitat/rockModels.ts - the footprint of every rock the renderer can pick.
 *
 * Purpose: a ring drawn "1.5 m from the rock" is only honest if the code knows
 * where the rock's EDGE is. The instance buffer carries a model index (`I_MODEL`)
 * and a scale, and the bake manifest (`public/models/rocks/manifest.json`) states
 * each model's `radiusM` - its footprint radius at scale 1. This file is that list,
 * in the manifest's own order, so `I_MODEL` indexes straight into it and the ring
 * starts at the stone's real edge instead of at a nominal 1 m (R2b, planner 01:17:
 * "per-model footprint radii from the asset manifest, indexed by I_MODEL, so the
 * ring starts at the real rock edge").
 * Inputs: nothing (pure data).
 * Outputs: ROCK_MODELS, one row per model, plus the same rows as a plain radius
 * list for `rockIndex.ts`.
 * Invariants: the order and the values MUST equal the manifest's `models` array -
 * it is the array the renderer loads its meshes from, and an index that drifts
 * puts one stone's ring on another stone. `rockModels.test.ts` compares this list
 * against the manifest file on disk, so a re-bake that changes the set fails a
 * test instead of quietly mis-laying the ring.
 * How to change safely: re-run the rock bake, copy the new `heightM`/`radiusM`
 * columns here in order, and re-measure the ring with `tools/hab_rocks.mjs`, which
 * prints each rock's model and face radius. */

/** One row of the rock bake manifest: the size the model was normalised to. */
export interface RockModelSize {
  /** the model's height at scale 1, metres (`manifest.json` `heightM`) */
  readonly heightM: number;
  /** its footprint radius at scale 1, metres (`manifest.json` `radiusM`) */
  readonly radiusM: number;
}

export const ROCK_MODELS: readonly RockModelSize[] = [
  { heightM: 1.473, radiusM: 2.022 },
  { heightM: 1.262, radiusM: 2.104 },
  { heightM: 1.1, radiusM: 1.481 },
  { heightM: 1.768, radiusM: 1.448 },
  { heightM: 1.205, radiusM: 1.753 },
  { heightM: 1.262, radiusM: 1.741 },
  { heightM: 0.529, radiusM: 0.778 },
  { heightM: 0.61, radiusM: 0.959 },
  { heightM: 0.736, radiusM: 1.07 },
  { heightM: 1.256, radiusM: 1.191 },
  { heightM: 0.768, radiusM: 1.347 },
  { heightM: 1.311, radiusM: 1.24 },
  { heightM: 0.745, radiusM: 1.042 },
  { heightM: 1.004, radiusM: 1.115 },
  { heightM: 0.144, radiusM: 0.181 }
];

/** The same list as plain radii, for an index that only needs the footprint. */
export const ROCK_RADII_M: readonly number[] = ROCK_MODELS.map((m) => m.radiusM);

/** The widest footprint in the set, metres - what a ring's reach must add before
 * it can reject a cell box (`rockIndex.ts`). */
export const ROCK_MAX_RADIUS_M = ROCK_MODELS.reduce((a, m) => Math.max(a, m.radiusM), 0);
