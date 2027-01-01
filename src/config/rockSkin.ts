/* config/rockSkin.ts - numbers of the stones' close-up skin (shaders/lib/rockSkin.glsl).
 * Purpose: tile sizes, relief and moss of every scanned rock, in one place.
 * Inputs: none. Outputs: ROCK_SKIN_V1.
 * Invariants: colours are linear. A scan whose layout breaks in the reduction is rebaked (tools/bake_rock_atlas.sh).
 * How to change safely: shoot a stone in the open and one under trees after every change. */
export const ROCK_SKIN_V1 = {
  /** metres one repeat of the stone scan covers: fine grain, wide shapes */
  stoneM: [1.5, 5.3],
  /** share of the scan's light and dark, strength of its relief */
  grain: 0.45,
  relief: 0.5,
  /** metres of one moss repeat, its relief, share of a stone it covers in full shade (its wettest part), weight of north side + skyline shade */
  mossM: 0.55,
  mossRelief: 0.9,
  mossAmount: 0.3,
  mossShade: 0.75,
  /** moss colour in its gaps and on its tips */
  mossLo: [0.016, 0.028, 0.006],
  mossHi: [0.13, 0.18, 0.032],
  /** tree cover map: metres one repeat covers, texels a side; a crown's radius in metres at size 1 */
  canopyM: 16384,
  canopyTexels: 2048,
  crownM: 4.2,
  /** cover at which a wood counts as full shade = 1 / this */
  canopyGain: 1.9
} as const;
