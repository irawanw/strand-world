/* grassTuft.ts - PT.11: the level 1 tuft field and level 2 meadow-patch site specs.
 * Purpose: DATA for the pt worker's 'tuft'/'patch' ground-sites jobs and the
 * render fields that draw them (render/grass/tuftField.ts, S3's patch field).
 * These are deliberately NOT GROUND_SPECIES rows: tufts/patches are the grass
 * LOD chain, scored by the blade field's own density (grassDensityAt as the
 * scoreMod), not by a habitat layer. The layer here is wide open (no bands =
 * habitat score 1 everywhere, no patch mask: patchFloor 1 in the worker), so
 * the density scoreMod is the whole survival rule - tufts grow exactly where
 * blades grow, at the row's lattice spacing.
 * Inputs: nothing but the HabitatLayer type.
 * Outputs: GRASS_OPEN_LAYER, GRASS_TUFT_SPEC (level 1, 20-150 m), MEADOW_PATCH_SPEC
 * (level 2, 120-900 m), TUFT_PRESETS (the moisture->preset rule shared by levels 1+2).
 * Invariants (playbook PT.11 sections 2-3): nothing here draws unless its
 * ?g11g1 / ?g11g2 arm is on; the worker kinds are 'tuft' and 'patch'.
 * How to change safely: spacingM is the cost lever (site count ~ ring^2 /
 * spacing^2); tune it, never a blade width. */
import type { HabitatLayer } from '../../../world/habitat/composition';

/** Score 1 on every candidate: empty bands multiply nothing, no co-location. */
export const GRASS_OPEN_LAYER: HabitatLayer = {
  slot: 'grassTuftOpen',
  bands: {},
  driftLongM: 60, driftBandHM: 4, driftCover: 0.5, driftEdge: 0.2,
  patchM: 30, patchCover: 0.5, stragglerRate: 0, density: 1,
  clumpPlants: [1, 1], clumpSigmaM: 0
};

/** One LOD-chain site row: what the worker's tuft/patch job needs. */
export interface GrassTuftSpec {
  readonly kind: 'tuft' | 'patch';
  /** worker purpose salt (its own stream, never a plant's) */
  readonly purpose: string;
  /** candidate lattice step, metres (level 1: tuft spacing; level 2: patch spacing) */
  readonly spacingM: number;
  /** site streaming ring radius, metres (tiles are fetched for this ring) */
  readonly streamRadiusM: number;
  readonly jitter: number;
  /** patch-noise wavelength, metres (read with patchFloor 1: no mask, only
   * the survival product uses it - kept explicit so the row is complete) */
  readonly patchScaleM: number;
  /** habitat-score lattice step, metres (0 = exact per candidate: the density
   * scoreMod is per-point, a lattice would smear it) */
  readonly latticeM: number;
  readonly keepMax: number;
  readonly layer: HabitatLayer;
}

/** level 1 (20-150 m): TreeGen tufts on a 1.8 m lattice inside a 160 m tile ring. */
export const GRASS_TUFT_SPEC: GrassTuftSpec = {
  kind: 'tuft', purpose: 'g11tuft', spacingM: 1.8, streamRadiusM: 160, jitter: 0.9,
  patchScaleM: 40, latticeM: 0, keepMax: 1, layer: GRASS_OPEN_LAYER
};

/** level 2 (120-900 m): 3x3 m meadow-patch impostor centres on a 3.2 m lattice. */
export const MEADOW_PATCH_SPEC: GrassTuftSpec = {
  kind: 'patch', purpose: 'g11patch', spacingM: 3.2, streamRadiusM: 900, jitter: 0.9,
  patchScaleM: 40, latticeM: 0, keepMax: 1, layer: GRASS_OPEN_LAYER
};

/** The TreeGen preset per site, by ground wetness (playbook S2): sedge on the
 * wettest, pasture on the driest, meadow between. Indices: 0 meadow, 1 pasture,
 * 2 sedge - the worker bakes this into the record's variant field. */
export const TUFT_PRESETS = ['meadow', 'pasture', 'sedge'] as const;
export type TuftPresetIndex = 0 | 1 | 2;
export function tuftPresetIndex(moisture: number, dryness: number): TuftPresetIndex {
  if (moisture > 0.75) return 2;
  if (dryness > 0.6) return 1;
  return 0;
}
