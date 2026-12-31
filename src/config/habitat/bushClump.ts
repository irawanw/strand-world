/* bushClump.ts - how a composition's CLUMP numbers become SCATTER-kind numbers.
 * (docs/G13_HABITAT.md 5 H5c, planner 21:00 1 and 2)
 *
 * Why this file exists: a habitat layer carries `clumpPlants`, `clumpSigmaM` and
 * `patchM`, but those are read by the FORB FIELD (`flowerField`), which plants a
 * cell grid of flowers. A shrub is not planted by the field - it is placed by
 * `CellScatter`, which knows only its kind's `cellM` (the lattice a group sits
 * in), `maxPerCell` (how many candidates a planted cell throws) and
 * `clusterWarpM` (the octave that decides per CELL whether it plants all of them
 * or none). Before this, a composition could say "5-12 per clump" and a shrub
 * scatter answered with 3 candidates in an 8 m cell and no per-cell gate at all:
 * the drift could only ever be scattered saplings. This file is the translation,
 * and it is the ONLY place those two vocabularies meet.
 *
 * Identity rule: this module is pure arithmetic. The ARMED gate lives in
 * config/habitatLab.ts (`habitatBushScatterTweak`), which answers null while the
 * habitat lab is closed, and the caller then hands `CellScatter` the shipped
 * tuning and the shipped sizes - so the live field scatters exactly as before.
 *
 * Units: metres and counts. The size multiplier is read from the composition's
 * OWN asset registry row (`fieldBush.scaleRange`), which no shipped scatter
 * reads, so naming a shrub size there cannot move the shipped world.
 *
 * How to change safely: the three mapping constants below are the whole
 * vocabulary; every number is in docs/TUNING.md. Do not move them into the
 * scatter module - the shipped tuning must stay untouched. */
import type { HabitatLayer } from '../../world/habitat/composition';

/** What the composition asked the shrub scatter to do. */
export interface BushScatterTweak {
  /** multiplies each variant's model size (height and across together) */
  readonly scaleMul: number;
}

/* `cellM` is deliberately NOT overridden. It was, at clumpSigmaM x 4 = 3 m, and
 * it emptied the frame: the lattice is how the scatter STREAMS (cellsPerFrame,
 * cellBudgetMs, nearSyncM are all sized against the shipped 8 m grid, and the
 * counting tools walk that grid), so a 3 m lattice over a 200 m draw distance is
 * 44x the cells to fill and nothing arrives. A shrub's group is therefore made of
 * the candidates ONE cell throws (`maxPerCell`) and the octave that decides per
 * cell whether it plants them all or none (`clusterWarpM`) - which is the whole
 * "tight group, open grass between" mechanism, without touching the lattice. */
export function bushScatterTweak(
  layer: HabitatLayer,
  scaleRange: readonly [number, number]
): BushScatterTweak {
  return { scaleMul: scaleRange[0] * 0.5 + scaleRange[1] * 0.5 };
}
