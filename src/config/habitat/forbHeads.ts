/* forbHeads.ts - where a flower HEAD sits in the sward it grows out of.
 *
 * Purpose: a forb's height in the shipped field is the species table's stem
 * (a dandelion scape of 45-65 cm). In a composition the thing that decides what
 * a flower LOOKS like is not that number on its own but the same number against
 * the grass it is standing in, so a composition states a TARGET - how far the
 * head top sits above the local blade top, and what share of heads sit at the
 * bottom of that band - and the stem is SOLVED from it here.
 *
 * Inputs: the composition's `ForbHeadTarget`, the grass tuning the lab draws
 * with (kind tier + moisture range + fan weights), the cell's moisture, and the
 * plant's own stem/head from world/scatter/forbs.ts.
 * Outputs: a stem height in metres.
 *
 * Invariants:
 * - `swardTopM` is the MEAN of the blade-height maths of
 *   src/shaders/grass/bladeHeight.glsl: height = mix(min,max,hash^exp) x
 *   mix(moistDry,moistMoist,field.r), capped at ceil, times the fan weights. The
 *   per-blade `hash` is unknown on the CPU, and E[hash^exp] = 1/(exp+1), so this
 *   is the sward top a patch of blades averages to - what tools/hab_heads.mjs
 *   measures on the live field and what the head is compared against.
 * - The species keeps its STATURE: `stature` is this species' mean stem over the
 *   tallest forb in the table (dandelion 0.55 m against yarrow's 0.75 m = 0.73),
 *   and it scales the position INSIDE the band, never the band itself - so the
 *   head top can never leave the composition's band, the hidden share is exactly
 *   `hiddenFrac`, and yarrow still stands above the dandelion.
 * - Nothing here reads the lab. The gate (labLayerScore.habitatForbHeads) hands
 *   `null` while the lab is closed and the caller then never calls this, which is
 *   what keeps the live field's flowers on the species table's own stems.
 *
 * How to change safely: the band and the hidden share are composition numbers
 * (config/habitat/compositions/*.ts) and every constant here is 0, 1 or 0.5 - a
 * different target is a one-line change in the composition, found through
 * docs/TUNING.md. */

/** What a composition wants this species' heads to do, in metres. */
export interface ForbHeadTarget {
  /** head top at the BOTTOM of the band: this many metres above the blade top */
  readonly aboveLoM: number;
  /** head top at the TOP of the band */
  readonly aboveHiM: number;
  /** share of the heads solved to the bottom of the band (partly hidden) */
  readonly hiddenFrac: number;
}

/** The blade-height numbers of one grass tier (GRASS_V1.near / .grass). */
export interface BladeKind {
  readonly heightMinM: number;
  readonly heightMaxM: number;
  readonly heightExp: number;
  readonly heightCeilM: number;
  /** bladeHeight.glsl's POPULATION step: a carpet blade takes uCarpetHeight, a
   * tussock blade uClumpHeight. The twin that solves forb stems has to carry it,
   * or a composition that lifts the carpet raises the canopy the GPU draws while
   * the measured blade top - and so the head band - stays where it was. */
  readonly carpetHeight: readonly [number, number];
  readonly clumpHeight: readonly [number, number];
  readonly tussockShare: number;
}

/** Mean blade top of one tier on ground of this moisture: the CPU mirror of
 *  bladeHeight.glsl averaged over the per-blade hash and the three fan blades. */
export function swardTopM(
  kind: BladeKind,
  moistHeight: readonly [number, number],
  tuftHeights: readonly number[],
  moisture: number
): number {
  const meanHash = 1 / (kind.heightExp + 1);
  const base = kind.heightMinM + (kind.heightMaxM - kind.heightMinM) * meanHash;
  const moistMul = moistHeight[0] + (moistHeight[1] - moistHeight[0]) * moisture;
  const tuft = tuftHeights.reduce((a, b) => a + b, 0) / tuftHeights.length;
  // both multipliers are mixed over a per-blade hash, whose mean is 0.5
  const carpet = (kind.carpetHeight[0] + kind.carpetHeight[1]) / 2;
  const clump = (kind.clumpHeight[0] + kind.clumpHeight[1]) / 2;
  const pop = carpet + (clump - carpet) * kind.tussockShare;
  return Math.min(base * moistMul, kind.heightCeilM) * tuft * pop;
}

/** How far above the blade top the head of the plant drawn at `u` (0..1) sits:
 *  the first `hiddenFrac` of the plants sit at the bottom of the band - their
 *  heads are level with the grass and half behind the blades - and the rest are
 *  spread across the band in the order of their own draw. */
export function headAboveM(t: ForbHeadTarget, u: number): number {
  const rest = 1 - t.hiddenFrac;
  if (u < t.hiddenFrac || rest <= 0) return t.aboveLoM;
  const k = (u - t.hiddenFrac) / rest;
  return t.aboveLoM + (t.aboveHiM - t.aboveLoM) * k;
}

/** The stem that puts THIS plant's head at its target height over a sward of
 *  `swardTop` metres: the head card's centre is the stem top and its radius is
 *  half the head diameter, so the stem is the target head top less that radius. */
export function stemForHead(
  t: ForbHeadTarget,
  swardTop: number,
  stature: number,
  headDiamM: number,
  u: number
): number {
  /* F5 (planner 10:40): the band is the contract, so stature may spread the heads
   * across it but never push one BELOW its floor - that is what put dandelion's p10
   * at 2.8 cm against a 3 cm target and hid heads in the sward. */
  const above = Math.max(t.aboveLoM, headAboveM(t, u) * Math.min(1, stature));
  return Math.max(0, swardTop + above - headDiamM * 0.5);
}
