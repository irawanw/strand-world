/* palms.ts - the V1c coastal palm rule (PLAN V1c: "coastal only ... within 60 m
 * of the waterline, altitude 1.5-25 m, grass/sand edge, clusters of 2-5, never
 * above snow/treeline"). Pure CPU, no three.js, like the rest of world/scatter.
 *
 * Purpose: the tree rule answers "is this ground in a grove"; a palm answers a
 * different question - "is this ground still coast". Both answers come from the
 * SAME splat query the ground is painted from, so a palm stand ends exactly where
 * the beach stops, and no fourth noise field can drift away from the look of the
 * land.
 *
 * Inputs: the TRUE ground height above sea level + a `SplatQuery` + SCATTER_V1
 *   (`palmAltMinM/MaxM/RampM`, the `palm` kind).
 * Outputs: `palmAltitudeGate` (0..1) and `createPalmScatter` (the CellScatter the
 *   renderer streams).
 *
 * How the brief's numbers map onto the fields:
 * - "within 60 m of the waterline": the `sand` layer only exists between
 *   WATER_V1.shore.sandFootM and sandTopM, so the kind's affinity for sand (and
 *   the gravel/grass line behind it) IS the distance test - no search for the
 *   nearest water, which would need the height field over a 60 m disc per
 *   candidate.
 * - "altitude 1.5-25 m": `palmAltMinM..palmAltMaxM`, measured on the TRUE height
 *   above sea (`probe.height.heightAt - probe.seaLevelM`). Two corrections to the
 *   brief's numbers: the 1.5 m floor sits ABOVE the flat of this world's beach
 *   (0.8-0.95 m on seed 7), so the floor here is the wash line and
 *   `palm.shoreFootM` lowers the SHARED shore gate for this kind alone - every
 *   other kind still stays off the sand; and the band must NOT read
 *   `SplatQuery.heightM`, which `warpQuery` bends (see the gate's comment).
 * - "never above snow/treeline": 25 m is below both by construction, so the band
 *   needs no extra gate. If `palmAltMaxM` is ever raised past the treeline, add
 *   the treeline gate here (do not widen the band alone).
 * - "clusters of 2-5": `clusterFloor: 0` on a 45 m field empties most cells, and
 *   inside a kept cell `maxPerCell: 5` with a mid-range density lands 2-4 of the
 *   5 candidates. The rng draw order is scatter.ts's, so this file must stay
 *   multiplication-only.
 *
 * Invariants:
 * - The gate is a PRODUCT of probabilities and consumes no randomness: adding it
 *   cannot move a rock, a shrub or a tree the seed already placed.
 * - `palmAltitudeGate` returns exactly 1 inside the band, so the kind's
 *   `densityByLayer` alone still sets the spacing.
 * - Both this band and the shared shore gate threshold `heightAt - seaLevelM`. If
 *   a future gate needs the splat's warped height, say so in its own comment: the
 *   two frames differ by up to `SPLAT_V1.warp.heightM` (30 m) and picking the wrong
 *   one silently empties a whole biome of the rule.
 *
 * How to change safely: move the band in config, not here. Re-run flora.test.ts
 * (its "the palm band (V1c)" block pins the band edges, the wash line, and that a
 * beach the warp reads as underwater still grows palms) and re-shoot `sea_shore` /
 * `shore_fly` (the two shore cameras). */
import { smoothstep } from '../../core/math';
import { SCATTER_V1, type ScatterTuning } from '../../config/scatter';
import type { ScatterKindTuning } from '../../config/scatterKinds';
import { densityRule } from './flora';
import {
  CellScatter,
  type DensityRule,
  type ModelSize,
  type ScatterProbe
} from './scatter';

/** 1 inside `palmAltMinM + ramp .. palmAltMaxM - ramp`, 0 outside the band plus
 * one ramp width.
 *
 * `heightAboveSeaM` is the TRUE ground height (`heightAt(x,z) - seaLevelM`), the
 * same number the shared shore gate in scatter.ts thresholds on - deliberately NOT
 * `SplatQuery.heightM`: `queryAt` runs that value through `warpQuery`, whose
 * landform-scale bend reaches tens of metres in the world-border band (measured on
 * seed 7 at x -2950: true +0.8 m, warped -21 m). A band on the warped value reads
 * "underwater" on dry sand, so the whole stand jumps inland and the beach stays
 * bare - which is exactly what the first V1c shots showed. */
export function palmAltitudeGate(
  heightAboveSeaM: number,
  tuning: ScatterTuning = SCATTER_V1
): number {
  const r = tuning.palmAltRampM;
  const inBand = smoothstep(
    tuning.palmAltMinM,
    tuning.palmAltMinM + r,
    heightAboveSeaM
  );
  const outBand = 1 - smoothstep(tuning.palmAltMaxM, tuning.palmAltMaxM + r, heightAboveSeaM);
  return inBand * outBand;
}

/** The palms: the shore-band layer affinity x the gentle-slope gate x the
 * altitude band. Its own rng stream (`scatter.palm`) so a palm never moves a
 * tree, and its own 45 m cluster field so a coastal clump is not tied to a
 * grove's 200 m one. */
export function createPalmScatter(
  seed: number,
  variantCount: number,
  variantSizes: readonly ModelSize[],
  probe: ScatterProbe,
  cfg: ScatterKindTuning = SCATTER_V1.palm,
  tuning: ScatterTuning = SCATTER_V1
): CellScatter {
  const base = densityRule(cfg);
  const sea = probe.seaLevelM;
  // One extra `heightAt` per candidate: cheap next to `queryAt`'s ~13 samples, and
  // it is the same sample the shore gate already takes, so the two gates agree.
  const density: DensityRule = (x, z, q) =>
    base(x, z, q) * palmAltitudeGate(probe.height.heightAt(x, z) - sea, tuning);
  return new CellScatter(seed, variantCount, variantSizes, probe, cfg, {
    stream: 'scatter.palm',
    clusterKey: 'scatter.palm.clump',
    density
  });
}
