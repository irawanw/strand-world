/* labColocation.ts - the distances a co-location rule measures, in the world the
 * lab is looking at (docs/G13_HABITAT.md 5, H5).
 *
 * Purpose: a composition rule says "daisy within 1.5 m of a stone", and someone
 * has to answer HOW FAR this cell is from the stone. The renderer already measures
 * both things to DRAW them - the worn path (world/habitat/trail.ts) and the rock
 * field the scatter plants (render/scatter/habitatRockIndex.ts hands it to
 * habitatLab) - so this answers from those, and a forb rule and a blade shader
 * cannot end up with two paths, two rings.
 *
 * Inputs: the armed lab (its plot, its trail shape, the rock field it was given).
 * Outputs: metres to the thing, or `NO_COLOCATION` when the lab is closed, the
 * point is outside the plot square, or the index does not exist.
 * Invariants: `NO_COLOCATION` is Infinity, never a big number - a finite stand-in
 * leaks a little gain over the whole map, which is the difference between "there
 * is no trail here" and "every cell is beside a trail". Outside the plot square
 * the answer is also `NO_COLOCATION`: the trail is not drawn there either, so a
 * rule may not act on ground the lab did not touch. `bank` and `hollow` have no
 * index yet, so a rule naming them stays silent - H5 measures them as silent
 * rather than passing them off as working.
 * How to change safely: a new index (a hollow field, a bank line) gets a getter
 * here, the record field it fills, and a `CoLocationKind` - in one commit, so no
 * rule can name an index nobody built. */
import { NO_COLOCATION } from '../../world/habitat/record';
import { trailDistanceM } from '../../world/habitat/trail';
import { habitatLabComposition, habitatLabSkirt, habitatLabTrail, habitatPlotWeight } from '../habitatLab';

/** Metres to the worn path (to its centreline, as the strip is drawn), or
 * `NO_COLOCATION` with the lab closed, off the plot, or with no trail in it. */
export function habitatTrailDistanceM(x: number, z: number): number {
  const shape = habitatLabComposition() ? habitatLabTrail() : null;
  if (!shape || habitatPlotWeight(x, z) <= 0) return NO_COLOCATION;
  return trailDistanceM(shape, x, z);
}

/** Metres to the nearest stone the world plants, or `NO_COLOCATION` with the lab
 * closed, off the plot, or before the renderer has handed over its rock field. */
export function habitatRockDistanceM(x: number, z: number): number {
  const skirt = habitatLabComposition() ? habitatLabSkirt() : null;
  if (!skirt || habitatPlotWeight(x, z) <= 0) return NO_COLOCATION;
  return skirt.distance.distanceM(x, z);
}
