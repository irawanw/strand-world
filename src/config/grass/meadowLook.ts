/* meadowLook.ts - the shared colour-drift ratios for the two meadow LODs.
 * Purpose: L1 tuft colour drift and L2 meadow patch looks read ONE pair of
 *   ratios so the hand-over at 120-150 m has no colour step.
 * Inputs: GRASS_V1.grass.lushColour / strawColour (linear RGB albedo).
 * Outputs: seedRatio = mix(M, S, 0.55) / M, strawRatio = mix(M, S, 0.85)*0.95 / M
 *   per channel, where M = 0.7 lush + 0.3 straw; plus the dark and sedge ratios.
 * Invariants: every ratio is relative to M (linear RGB).
 * How to change safely: move a number here and both LODs follow; judge with the
 *   CP1/CP2 pairs in one shot each. */
import { GRASS_V1 } from '../grass';

export type MeadowV3 = [number, number, number];

export const MEADOW_LOOK = {
  /** dense dark tussock target as a ratio of M */
  darkRatio: 0.6,
  /** wet-ground sedge fixed ratio: blue-green, skips the noise drift */
  sedgeRatio: [0.62, 0.82, 0.8] as const
} as const;

/** Blade palette mean M = 0.7 lush + 0.3 straw, linear RGB. */
export function meadowBladeMean(): MeadowV3 {
  const L = GRASS_V1.grass.lushColour, S = GRASS_V1.grass.strawColour;
  return [0, 1, 2].map((k) => 0.7 * L[k]! + 0.3 * S[k]!) as MeadowV3;
}

/** Seeding-grass and dry-straw target albedos as ratios against M. */
export function meadowLookRatios(): { seed: MeadowV3; straw: MeadowV3 } {
  const S = GRASS_V1.grass.strawColour;
  const M = meadowBladeMean();
  const mixM = (t: number, gain: number): MeadowV3 =>
    M.map((v, k) => ((v * (1 - t) + S[k]! * t) * gain) / v) as MeadowV3;
  return { seed: mixM(0.55, 1), straw: mixM(0.85, 0.95 * 1.1) };
}
