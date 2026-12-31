/* world/habitat/skirt.ts - the ring of better ground a rock stands in
 * (docs/G13_HABITAT.md 4 H4).
 * Purpose: in the refs a boulder is never an island of bare dirt. Grass stands
 * taller and flowers thicken in the narrow ring against a stone - shelter from
 * the wind, the soil that has gathered at its foot, the moisture that hangs
 * there - and the ring is what makes a rock look PLANTED IN the hillside rather
 * than dropped on it. This answers, for one rock field, "how much of that ring
 * is this point standing in", and turns the answer into the multipliers the
 * consumers need. The composition names the ring and the gains
 * (`RockSkirtRules`); nothing here knows what a rock model looks like.
 * Inputs: a `RockDistance` - the caller's rock field (world/scatter/rockIndex.ts
 * in the game, a plain list in a test) - and the ring numbers.
 * Outputs: `skirtInfluence` 0..1 (0 = no rock within the ring), `skirtGrassMul`
 * and `skirtForbMul` (1 = no change), `skirtSoilDarken` (0 = no change).
 * Invariants: pure, no three.js, no randomness, no config import. The weight is
 * a smoothstep across the ring, so it neither starts nor ends on a line (the
 * no-pop rule); every multiplier is EXACTLY 1 and the soil term EXACTLY 0 at
 * weight 0, which is what keeps a world with no rock in range bit-for-bit the
 * world without this file. NO numeric literal except 0, 1, 0.5
 * (docs/CODE_RULES.md 4a).
 * How to change safely: the ring and the gains are data, not numbers here. If
 * the shape of the falloff changes, re-measure the H4 gate with
 * tools/hab_skirt.mjs before quoting the old ratio. Pinned by skirt.test.ts. */
import { smoothstep } from '../../core/math';

/** Where the rocks are. `rockIndex.ts` answers this from the same generator the
 * renderer streams; a test answers it from a list. */
export interface RockDistance {
  /** distance in metres to the nearest rock centre, +Infinity if none in range */
  distanceM(x: number, z: number): number;
}

/** The ring, as the composition states it: no change inside `ringMinM` (that
 * ground is the rock's own), fading out by `ringMaxM`. */
export interface RockSkirtShape {
  readonly distance: RockDistance;
  readonly ringMinM: number;
  readonly ringMaxM: number;
}

/** How much of the ring this point is in: 1 against the stone, 0 outside
 * `ringMaxM`, smoothstep between. A null shape (no lab, no rocks) is 0. */
export function skirtInfluence(s: RockSkirtShape | null, x: number, z: number): number {
  if (!s) return 0;
  const d = s.distance.distanceM(x, z);
  if (!(d < s.ringMaxM)) return 0;
  return 1 - smoothstep(s.ringMinM, s.ringMaxM, d);
}

/** The sward in the ring: `grassRaiseFrac` taller at the stone, easing back to
 * exactly 1 by the outer edge. Raised, not thickened - the refs' ring is taller
 * grass, not more of it. */
export function skirtGrassMul(w: number, raiseFrac: number): number {
  return 1 + raiseFrac * w;
}

/** The forb field in the ring: `flowerGain` times the open-ground weight at the
 * stone, easing back to 1 (the H4 gate: >= 2x open-ground density). */
export function skirtForbMul(w: number, gain: number): number {
  return 1 + (gain - 1) * w;
}

/** How much darker the soil under the ring is (`soilDarken`, the moist ground at
 * a stone's foot): 0 outside, the full amount against the rock. 0 is the
 * identity for every ground reader, so this term can land later than the rest
 * without the ring looking undarkened in a way the shot tools cannot see. */
export function skirtSoilDarken(w: number, amount: number): number {
  return amount * w;
}
