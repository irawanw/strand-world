/* understory.ts - the `?gUnder=1` near understory arm (dense-grass coverage lever 1).
 * The worm camera's <2 m band shows soil and dry litter between blade bases
 * while refs 02-03 read as one dark-green mass down to the ground (bottom-22 %
 * strip: grass 50.7 % vs refs 87.6-96.3 %, committed near-band review). This
 * arm paints the GROUND under the near band as understory: the shell POM
 * carpet stays on (it fades out under the near band by default - the bright
 * tip carpet there washed the soil flat, bisected in the near-band review)
 * but its tone is pushed into deep shadow green, and the POM gaps fill with
 * dark green instead of soil. No geometry, no new texture: a few ALU ops in groundShell.
 * Inputs: none (pure tunables). Output: UNDER_V1 read by App/terrainMaterial.
 * Units: metres, unitless mix factors. Invariant: flag off => no G_UNDER
 * define, no uniform read, flags-off golden stays byte-identical.
 * How to change safely: keep band[0] >= 0.4 m (POM march at exact grazing
 * degenerates right at the eye) and rangeM > band[1]; the tone must stay
 * DARKER than the blade albedo or the floor out-shades the sward (near-band bisect). */

export interface Understory {
  /** shell band fade-in (start m, full m) pulled under the near blades */
  band: readonly [number, number];
  /** how deep the understory tone reaches, metres (fade out by here) */
  rangeM: number;
  /** 0..1 mix of the POM tip colour toward the deep understory tone */
  tipMix: number;
  /** 0..1 mix of the POM gap colour toward deep understory shade */
  gapMix: number;
}

/** v1: mid dark green (0.16 + 0.20*tipH) at 55 % tip mix / 65 % gap mix -
 * strong enough to kill olive soil reads, weak enough to keep soil texture
 * through the fill (the washed attempt was a ~0.8 full-colour carpet). */
export const UNDER_V1: Understory = {
  band: [0.5, 1.5],
  rangeM: 8,
  tipMix: 0.55,
  gapMix: 0.65
};
