/* tone.ts - the `?gTone=1` palette arm (docs/G7_GRASS_DENSE.md, near-band palette).
 * The `?gNear` band reads tall and closed but the ground between clumps is a
 * flat olive wash and the blades are yellow straw, while refs 02-03 show deep
 * green mass with dark shadow gaps (the near-band crops in bench/shots). This arm
 * pulls the three palette knobs the verdict named: the shell POM gap shadow
 * (deeper + tinted toward sward shade), the shell tip albedo (darker), and a
 * per-blade albedo pull (darker, greener).
 * Inputs: none (pure tunables). Output: GRASS_V1.tone inside GrassTuning.
 * Units: multipliers on linear-light colours; gapTintK is the mix weight of
 * the deep-green shadow colour into a gap. Invariant: with the flag OFF every
 * uniform keeps its neutral default (1,1,1 / 0.55 / 0 / 1), so the flags-off
 * build is byte-identical.
 * How to change safely: these multiply ALBEDO, not light - keep bladePullK's
 * max channel <= 1 (the arm may only darken, never brighten, or the gates
 * compare a brighter world against the ref floors). */
export interface TonePull {
  /** shell POM: gap albedo multiplier at full band (default 0.55) */
  shellGapK: number;
  /** shell POM: mix weight of the deep sward-shade colour into a gap */
  shellGapTintK: number;
  /** shell POM: tip albedo multiplier */
  shellTipK: number;
  /** blade/moss/near: per-channel linear albedo pull (r, g, b) */
  bladePullK: readonly [number, number, number];
}

/** v2: gaps 0.55 -> 0.42 with a 0.45 deep-green tint, tips 12 % darker. The
 * blade pull is a HUE move measured on the near-band crops (g7e4 vs refs
 * 02-03): our band sits at G/R 1.00 (straw + tip populations dominate), the
 * refs at 1.24 - so R is cut 20 % and B 22 % while G is nearly untouched.
 * Predicted composite G/R ~1.25, B/R ~0.45 (refs 1.24 / 0.57). */
export const TONE_V1: TonePull = {
  shellGapK: 0.42,
  shellGapTintK: 0.45,
  shellTipK: 0.88,
  bladePullK: [0.80, 0.99, 0.78]
};

/** v3 (`?gTone=2`, final pass): the ship candidate measures the ref01
 * bottom-22 % strip at G/R 1.107 / B/R 0.439 vs refs 1.359-1.375 / ~0.57
 * (ship-vs-refs composite in bench/shots). R cut 30 % instead of 20 %
 * (predicted band G/R ~1.27), B pulled UP 0.78 -> 0.84 (B/R is UNDER the refs,
 * not over - v2 over-cut it), gaps 0.42 -> 0.36 with a 0.55 tint, tips 16 %
 * darker: the refs' mass has dark gaps, ours were mid-grey. */
export const TONE_V2: TonePull = {
  shellGapK: 0.36,
  shellGapTintK: 0.55,
  shellTipK: 0.84,
  bladePullK: [0.70, 1.0, 0.84]
};

/** Arm selector: gTone=1 -> v2, gTone>=2 -> v3. OFF stays identity upstream. */
export function toneFor(gTone: number): TonePull {
  return gTone >= 2 ? TONE_V2 : TONE_V1;
}

/** The shell POM triple (gap, gapTint, tip) for the arm - App.ts argument. */
export function shellToneK(gTone: number): [number, number, number] {
  const t = toneFor(gTone);
  return [t.shellGapK, t.shellGapTintK, t.shellTipK];
}
