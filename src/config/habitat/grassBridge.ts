/* grassBridge.ts - one composition's `GrassStructure` applied to the grass
 * tuning (docs/G13_HABITAT.md 4 H3, and 3b: the numbers stay in the
 * composition).
 *
 * Purpose: the sward's STRUCTURE - how big a tuft is, how tall the wet ground
 * grows - is a habitat question, but the grass systems read `GRASS_V1` as a
 * singleton. This is the one place where the two meet: it returns a NEW tuning
 * with the composition's numbers on top, and `config/habitatLab.ts`
 * `habitatGrass()` hands it to every consumer, so the CPU bake twin, the layout
 * margin and the GPU uniforms all read the same object and cannot disagree.
 *
 * Inputs: the shipped base tuning, a composition's `GrassStructure`, and the
 * composition's free-form `grassOverride` record (any other look key).
 * Outputs: a new GrassTuning. `base` is never mutated - the live grass keeps its
 * own numbers, which is what lets the lab run a different meadow.
 * Invariants: with a structure whose tuft mean equals the shipped cell and a
 * moisture range of [1, 1] the result is deep-equal to the base (the test pins
 * it), and `moistHeight` / `clumpCellM` stay positive. `moss` and `turf` keep
 * their own cells: the tuft rule is about the sward, not about a moss dome.
 * How to change safely: a new structure number gets a field in
 * `world/habitat/composition.ts` (GrassStructure), a line here, a TUNING.md row
 * and a value in each composition - never a literal in a shader or a render
 * file. */
import type { GrassStructure } from '../../world/habitat/composition';
import { applyGrassOverride } from '../../world/habitat/composition';
import type { GrassOverride } from '../../world/habitat/composition';
import type { GrassKindTuning, GrassTuning } from '../grass';

/** The tuft's cell edge in metres: the mean of the composition's range. The
 * per-clump spread and jitter are FRACTIONS of the cell in both twins, so one
 * number here moves the whole clump field and nothing else. */
export function tuftCellM(s: GrassStructure): number {
  return (s.tuftMinM + s.tuftMaxM) * 0.5;
}

/** One sward kind with the composition's tuft cell. The empty-cell SHARE is
 * scaled by the cell ratio: `clumpEmpty` is a share of CELLS, so a tuft twice
 * as wide leaves the same fraction of the ground bare in patches twice as
 * wide - at the meadowSlope's 2 m tuft that read as dark 2 m holes (the R1c
 * review's "hair plugs on bare dirt"). Dividing by the growth keeps the bare
 * AREA the shipped tuning chose and only the tuft gets bigger. */
/** The composition's clump SHAPE, on top of the shipped kind. Every field falls
 * back to the kind's own, and the shipped kind names none of them, so the live
 * sward keeps the square lattice it has and only the lab's sward goes round.
 * `carpetHeightUp` lifts the base carpet, which is what covers the ground between
 * tufts once the bare cells stop being square holes. */
function withTuft(k: GrassKindTuning, cellM: number, s: GrassStructure): GrassKindTuning {
  const out: GrassKindTuning = {
    ...k,
    clumpCellM: cellM,
    clumpEmpty: k.clumpEmpty * (k.clumpCellM / cellM)
  };
  // Named, not defaulted: a structure that asks for nothing leaves the kind's own
  // (absent) shape, which is the square lattice, so the bridge stays a no-op.
  if (s.clumpRound !== undefined) out.clumpRound = s.clumpRound;
  if (s.clumpLobes !== undefined) out.clumpLobes = s.clumpLobes;
  if (s.clumpEmptyFieldM !== undefined) out.clumpEmptyFieldM = s.clumpEmptyFieldM;
  if (s.clumpEmptyCut !== undefined) out.clumpEmptyCut = s.clumpEmptyCut;
  const up = s.carpetHeightUp;
  if (up !== undefined && up !== 1)
    out.carpetHeight = [k.carpetHeight[0] * up, k.carpetHeight[1] * up];
  return out;
}

export function grassTuningWith(
  base: GrassTuning,
  structure: GrassStructure,
  extra: GrassOverride = {}
): GrassTuning {
  const cellM = tuftCellM(structure);
  return {
    ...applyGrassOverride(base, extra),
    moistHeight: [structure.heightDryFrac, structure.heightMoistFrac] as const,
    // the composition names the pale fraction; the per-blade spread stays the shipped one
    dryTip: [structure.dryTipFrac, base.dryTip[1]] as const,
    tonePatchM: structure.tonePatchM,
    // the straw pull is the composition's; the lattice shape is the grass config's
    toneStrawK: structure.toneStrawFrac,
    grass: withTuft(base.grass, cellM, structure),
    near: withTuft(base.near, cellM, structure)
  };
}
