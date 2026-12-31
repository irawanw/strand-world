/* standIn.ts - CP2.5c (docs/realism/R2_grass.md): what the GROUND does where the blades
 * stop being drawn, so a walked meadow does not fall into a dark band at 10-15 m.
 *
 * User 09:40: "when I walk close the grass is green, but where the grass is hidden
 * (probably 10-15 m) it shows dark green - a weird experience."  User 09:50 widened it to
 * BOTH modes: "It happened before realism, an old bug - we must make it seamless when
 * walking." So the mechanism is one code path (ground/groundGrassFloor.glsl) and only
 * `liftK` differs per mode.
 *
 * Where the blades end: `lib/bladeCover.glsl` turns the blade kind's own layout
 * (r0 7.35 m, farM 100 m, fadeM 25 m) into cover(d). The thinning the user walks into is
 * the (r0/d)^2 share: 0.54 at 10 m, 0.38 at 12 m, 0.24 at 15 m, 0.06 at 30 m.
 *
 * WHY THERE IS NO ALBEDO HERE (the brief's step 3 asked for a `uCanopyAlb` mix):
 * `groundGrassFloorCol` already paints the floor with `bladeMeanCol(uLushColour,
 * uStrawColour, gapDry)` - the coverage-weighted mean of these same blades AS RENDERED
 * (lib/meadow.glsl:66-75). Mixing toward a canopy colour measured off a lit crop of the
 * sward (c1 sward band [58.1, 86.4, 36.3], tight patch [57.0, 88.2, 35.2] sRGB) therefore
 * adds the blades' light a second time: measured at +37 % on a 20 m box at c1, the mirror
 * image of the bug. The blade's own hue is RL2.4b's olive tint (`0f21086`, real only) and it
 * is already in `bladeMeanCol`'s inputs as rendered; `tint` below is the per-channel pull the
 * planner added at 11:50. What the floor really lacks is the blades' LIGHT, so this group is
 * one gain plus that pull.
 *
 *   liftK - the ground's share of the blade tip/transmission lift (CP2.5), applied through
 *           the blade's own half-lambert wrap. 0 = no lift; a lift, never a cut.
 *   wrap  - NOT tuned: the blades' half-lambert, copied from bladeFragLight's
 *           `clamp((ndl + 0.4) / 1.4, 0, 1)` so the stand-in darkens like a canopy does.
 *
 * Gate (CP2.5c-R replaced the two-box instrument, which could not see the problem: at c1 no
 * 60x30 window nearer than 30.5 m is even half ground - the sward hides its floor):
 * `tools/band_profile.py` walks 40 px row bands with the `?dbg=67` depth per band and prints
 * lum, G/R and |lap| per frame. Adjacent bands must stay within 0.90-1.10 luminance and
 * |dG/R| <= 0.08 from 7 m to 40 m, at h1 and c1, in both modes.
 *
 * Kill arm: `?tk=STANDIN` compiles the term out (both modes), `?rk=STANDIN` pins cover to 1
 * in the real arm; both restore the previous plate exactly.
 * How to change safely: re-measure the two boxes after any blade-lighting change (CP2.5's
 * cavity, RL2.4b's olive tint) - `liftK` is calibrated against how much brighter a lit
 * canopy is than the floor under it, and that gap moves with the blade light. */

export interface StandInTuning {
  /** Gain on the blade tip/transmission lift, applied through `wrap`. */
  readonly liftK: number;
  /** The blades' half-lambert wrap (bladeFragLight), carried not tuned. */
  readonly wrap: number;
  /** Planner 11:50 (user: "make it seamless when walking"): per-channel gain that pulls the
   * ground's grass colour toward the blades' RENDERED hue past the blade fade, weighted by
   * gd x (1 - cover). [1,1,1] = identity. Measured per mode: the live seam is a HUE gap
   * (near blades G/R 1.58 vs far ground 1.22 at c1, luminance only 8 % apart). */
  readonly tint: readonly [number, number, number];
  /** RL2.5c-3 (user: the ground "became camo"): blend weight on the baked mottle - three
   * fields of `render/materials/noiseTex.ts` at tile spans 465 m, 150 m and 28 m, giving the floor past
   * the blades tussocks and hollows instead of a flat wash. Weighted by gd x (1 - cover) x
   * this, so the floor UNDER the blades keeps its own 3 m mottle. `?tk=MOTT` compiles it out.
   * SHIPPED 0 IN BOTH MODES (measured 11-11 13:31, c1 `?real=1`, ABAB on the deployed preview,
   * GPU `main`): the three fetches cost **+0.278 ms** at mott 1 (4 pairs, spread 0.206), over the
   * CP2.5c-R ceiling of 0.2 ms, and buy +2.4 % band mean and +1 % detail on c1's 38-44 m band -
   * nothing at 7-40 m, where `?dbg=68` shows the sward paints the pixels, and nothing at h1,
   * where the ground's grass paint is ~0. The shader tests this number before fetching, so 0 is
   * free; one line here turns the patchwork back on if the planner wants it.
   * RL2 FIX.1: real ships 1, live 0 - and in real the shader multiplies this dial by
   * `uAir` (config/grass/air.ts), so the branch stays shut below 6 m of camera height
   * and the +0.278 ms above is a cost the walking cams no longer pay. Above 30 m it is
   * the aerial view's only light variation (R2_FIX.md FIX.1 step 4). */
  readonly mott: number;
}

/** REAL (`?real=1`): CP1.7 darkens the sward cavity and CP2.5 lifts the blades, so the
 * floor behind the fade is short of light. The linear extrapolation this file first carried
 * FAILED (it predicted c1 1.053 at liftK 0.30 and the box measured 1.173): c1's far band
 * luminance is `57.01 + 16.0 + 18.7 x liftK`, and the +16.0 is CP2.5c's cavity `cover`
 * scale, not the lift - so the cavity fix alone already puts c1 at 1.089 and NO liftK >= 0
 * satisfies c1's 1.08 ceiling. `liftK` therefore sits at a token 0.1 (kept non-zero so the
 * term stays live in the plate) and the seam is carried by `tint`.
 *
 * RL2.5c-2 `tint`, per channel = mean RGB of the 12-18 m band / mean RGB of the 25-40 m band,
 * `tools/band_profile.py` depths, x 500-1100 at h1 and 700-1300 at c1, one fresh build:
 *   h1  near [48.6, 62.3, 18.9]  far [46.2, 62.8, 17.1]  -> [1.052, 0.992, 1.105]
 *   c1  near [65.7, 90.9, 30.5]  far [71.0, 94.2, 38.7]  -> [0.925, 0.965, 0.788]
 * The two cams disagree on B (h1 wants more, c1 much less - h1's 25-40 m band is a hazy
 * valley floor, c1's is a lit slope), so the shipped value is the mean of the two: the hue
 * pull each cam actually needs is the G/R term, which agrees. */
export const GRASS_STANDIN_REAL: StandInTuning =
  { liftK: 0.1, wrap: 0.4, tint: [0.99, 0.98, 0.95], mott: 1 };

/** LIVE: the same boxes say the opposite - the far band is ALREADY brighter than the near
 * one (c1 OFF 1.074, h1 OFF 0.961), so a lift would widen the gap, not close it (0.25 put
 * c1 out of the gate at 1.128). Live therefore keeps the current colour (user 09:50) and
 * takes only the cavity/AO `cover` scale, which is a physics fix, not a look change.
 *
 * RL2.5c-2: what live DOES need is hue. The user's "ground became camo" is the near band
 * reading as a different plant than the far band at the same luminance, and the numbers say
 * hue, not light - the luminance bands are already inside the gate (h1 far/near 0.956,
 * c1 1.010) while h1's G/R steps 1.33 -> 1.24 across 12-40 m (gate |dG/R| <= 0.08).
 *   h1  near [68.4, 90.9, 34.4]  far [69.4, 85.9, 30.1]  -> [0.986, 1.058, 1.143]
 *   c1  near [76.9, 114.1, 43.8]  far [79.6, 114.2, 49.0]  -> [0.966, 0.999, 0.894]
 * Mean of the two cams, and note the size: 2-3 % per channel, one step of green pulled out
 * of the far band. `liftK` stays 0 - raising it is the dial for a luminance gap, and live
 * does not have one. If the user reports the band in live too, liftK is the one to raise -
 * not the hue. */
export const GRASS_STANDIN_LIVE: StandInTuning =
  { liftK: 0, wrap: 0.4, tint: [0.98, 1.03, 1.02], mott: 0 };
