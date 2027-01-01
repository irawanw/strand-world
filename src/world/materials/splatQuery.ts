/* splatQuery.ts - the two shapes the splat engine reads and writes.
 * Purpose: `SplatQuery` (what a place IS) and `SplatLayer` (one winner and its share) are
 * imported by the rule engine, the GPU table encoder, the scatter passes, the forb/grass
 * tile builders and the worker bake - so they live on their own, as pure types, and
 * world/materials/splat.ts re-exports them for every existing importer.
 * Inputs: none (types only; nothing here exists at runtime).
 * Outputs: `SplatQuery`, `SplatLayer`.
 * Invariants: the units are the ones config/materialsTypes.ts `MatRule` bands are written
 * in (degrees, metres above mean sea level, normalised curvature, 0..1 wetness, 0..1
 * canopy), and the values arrive ALREADY warped (warp.ts) - the rule engine must never see
 * an unwarpd number or a border stops being a border.
 * How to change safely: a new field is a new band input, so it needs the GLSL twin in
 * shaders/lib/splat.glsl and the encoder in world/materials/splatTable.ts in the same
 * commit. Keeping this file type-only is what lets splat.ts re-export it at zero cost: a
 * RUNTIME re-export of a hot constant would put a module lookup in the bake's inner loop. */

/** What a place IS, in the units the table's bands are written in. */
export interface SplatQuery {
  /** surface slope, degrees from horizontal (0 flat, 90 vertical), with the
   * border warp (warp.ts) already applied - the value the bands threshold on */
  readonly slopeDeg: number;
  /** height above mean sea level, metres, likewise warped */
  readonly heightM: number;
  /** normalised surface curvature: -1 hollow, 0 ramp/flat, +1 crest */
  readonly curvature: number;
  /** ground wetness 0..1 (world/materials/fields.ts) */
  readonly moisture: number;
  /** the VEGETATION wetness (fields.ts vegMoistureAt: weather + landform, without the
   * 12-30 drainage lines and dry patches) - what tree/bush placement gates on, so the
   * ground pass never re-plants the forest. Omitted = same as `moisture`. */
  readonly vegMoisture?: number;
  /** canopy density 0..1 (world/materials/fields.ts) */
  readonly forest: number;
  /** share of open sand or ash a satellite saw here (world/earth/cover.ts); absent = none */
  readonly sand?: number;
}

/** One winning layer and its share of the surface. */
export interface SplatLayer {
  readonly layer: number;
  readonly weight: number;
}

