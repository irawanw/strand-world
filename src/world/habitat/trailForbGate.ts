/** trailForbGate.ts - the forb kill of the worn path, dilated by a margin.
 * Purpose: `trailForbMul` judges ONE point, and it is right about the path the CPU
 * knows. The strip the ground SHADER draws wanders with its bay noise, so a head the
 * point test left just off the walked core can still stand on visible dirt a metre
 * along (measured at the c1 far bend, R-F3b). This file dilates the kill.
 * Inputs: an influence sampler (so the caller keeps its own trail shape), the point,
 * the two numbers `trailForbMul` takes, and the margin in metres.
 * Outputs: a 0..1 density multiplier, the WORST answer over the point and a cross.
 * Invariants: `marginM` 0 is exactly `trailForbMul` - one call, no arithmetic change;
 * the taps are symmetric, so the dilation has no direction; nothing here knows the
 * lab, so a caller with no plot armed still returns its own 1.
 * How to change safely: the taps stay a symmetric cross; add a diagonal pair only
 * with a measurement that the cross still lets a head through, and re-run the c1 far
 * bend crop in bench/review. */
import { trailForbMul, type TrailGraze, type TrailInfluence } from './trail';

/** one metre out in each of the four directions, scaled by the caller's margin */
const TAPS: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function trailForbMulDilated(
  influenceAt: (x: number, z: number) => TrailInfluence,
  x: number,
  z: number,
  edgeGain: number,
  coreKillFrac: number | undefined,
  marginM: number,
  killRampM = 0,
  graze?: TrailGraze
): number {
  const at = (px: number, pz: number): number =>
    trailForbMul(influenceAt(px, pz), edgeGain, coreKillFrac, killRampM, graze);
  let mul = at(x, z);
  if (marginM <= 0) return mul;
  for (const tap of TAPS) mul = Math.min(mul, at(x + tap[0] * marginM, z + tap[1] * marginM));
  return mul;
}
