/* bladeDetail.ts - the surface paint and the shape kinks a single blade carries
 * (docs/G7_GRASS_DENSE.md R2). One record per feature, one query arm per
 * feature, so a look change can be priced alone:
 *
 *   crease  `?gCrease=1`  a leaf is a folded tube: light comes off the two
 *             shoulders and the axis between them stays dark. Our blades are
 *             flat ribbons whose only across-width shading is the wide
 *             midrib-to-edge fold, so a face-on blade is one flat value with a
 *             soft gradient and no core. (bladeCreaseMask)
 *   spread  `?gSpread=1`  a sward is a pile of individuals: today the per-blade
 *             lightness swing is +-12 % and the hue swing +-0.3/0.4 of a channel,
 *             which reads as one green tint with noise on it. These are
 *             MULTIPLIERS on those swings (1 = today). (bladeVariation)
 *   back    `?gBack=1`    a blade seen edge-on is a thin sheet of leaf and the
 *             key goes THROUGH it: without that lobe a backlit sward's
 *             silhouettes go flat grey instead of glowing. (bladeFragLight)
 *   vein    `?gVein=1`    lengthwise ridges - a few furrows running the length
 *             of the blade, visible as a fine cross-band that dies before its
 *             pitch aliases. (bladeFragLight's normal)
 *   kink    `?gKink=1`    a blade's axis is not a straight line: a smooth
 *             sideways arc, so neighbours do not read as copies of one lean.
 *             (bladeLeanAfterClamp)
 *   hair    `?gHair=1`    a blade thinner than a pixel rasterizes as a dotted
 *             dash where the density dither keeps it; it is a hairline, so it
 *             gets the pixel it covers at reduced contrast, not a string of
 *             dots. (grass.frag's dissolve)
 *
 * Inputs: none (pure tunables). Output: CREASE_V1 and BLADE_LOOK_V1, read by
 * render/grass/grassMaterial.ts, which packs them into uCrease, uSpread, uBack,
 * uVein, uKink and uHair. Units are on each field.
 * Invariant: every arm OFF (the shipped default until a look is approved) makes
 * its uniform the identity - (0,0,0) / (1,1) / gain 0 / amp 0 / 0 / 0 - so the
 * flags-off build is byte-identical to the golden baseline.
 * How to change safely: one feature per field group; never move a number between
 * features, and keep the identity values, or `?gX=0` stops being the A/B off. */

/** The crease line on the blade axis. */
export interface BladeCrease {
  /** half-width of the dark core, fraction of the blade half-width (vAcross) */
  readonly halfWidth: number;
  /** albedo multiplier at the axis (1 = no line) */
  readonly dark: number;
  /** blade screen width (px) below which the line fades out */
  readonly minPx: number;
}

/** v1: a 16 % core at 65 % darkening, gone under 5 px of blade width. */
export const CREASE_V1: BladeCrease = {
  halfWidth: 0.16,
  dark: 0.35,
  minPx: 5
};

/** The other four look features, as the multipliers/amplitudes the shaders
 * apply. Every field's OFF value is the identity of its own term. */
export interface BladeLook {
  /** spread on the per-blade lightness swing (1 = today's +-12 %) */
  readonly lightK: number;
  /** spread on the per-blade hue swing (1 = today's +-0.3 R / 0.4 B) */
  readonly hueK: number;
  /** backlight: exponent of the sun-facing lobe (Blinn-style tightness) */
  readonly backPow: number;
  /** backlight: albedo gain of the transmitted term (0 = off) */
  readonly backGain: number;
  /** backlight: how much of the term is tip-weighted (0 = flat, 1 = tips only) */
  readonly backTip: number;
  /** veins: ridges across the full blade width (dimensionless) */
  readonly veinRidges: number;
  /** veins: normal tilt amplitude, 1 = the ridge face fully turned (0 = off) */
  readonly veinAmp: number;
  /** kink: sideways arc reach at mid height, metres (0 = off) */
  readonly kinkM: number;
  /** hairline: the screen width (px) at which a blade is a hairline */
  readonly hairPx: number;
  /** hairline: how far a hairline blade goes to its own mean (0 = keep dots) */
  readonly hairFade: number;
}

/** v1: double the lightness spread, half again the hue spread; an edge-on blade
 * transmits 45 % of its albedo in a tight sun lobe, weighted to the lit tip;
 * three veins at a quarter-normal tilt; a 2 cm mid-height kink; a sub-pixel
 * blade keeps one pixel at half contrast. */
export const BLADE_LOOK_V1: BladeLook = {
  lightK: 2,
  hueK: 1.5,
  backPow: 2,
  backGain: 0.45,
  backTip: 0.4,
  veinRidges: 3,
  veinAmp: 0.25,
  kinkM: 0.02,
  /** Hairline threshold and dim. S4 (user, twice): "thin grass dithered dot ... really
   * degraded" - the 0.75 px threshold left every 1-3 px blade on the 4x4 screen door, and
   * end-on blades (whose `fwidth(vAcross)` underestimates their screen width) never
   * armed it at all, so their far fade drew as a row of pale dots. At 6 px the whole
   * sub-visible band draws SOLID and trades its missing coverage for tone (hairFade 0.3,
   * gentler than the old 0.5 so the sward's lower-half mean stays within 3 of before).
   * Only the real mode arms the feature (grassSystem's `hairlineArm`); BLADE_LOOK_OFF
   * keeps hairFade 0, so live and every arm-off golden are unchanged. */
  hairPx: 6,
  hairFade: 0.3
};

/** The identity record: what the shaders see when every arm is off. */
export const BLADE_LOOK_OFF: BladeLook = {
  lightK: 1,
  hueK: 1,
  backPow: 2,
  backGain: 0,
  backTip: 0.4,
  veinRidges: 3,
  veinAmp: 0,
  kinkM: 0,
  hairPx: 1,
  hairFade: 0
};

/** The five `?gX` flags that select the look features (0/junk = off). */
export interface BladeLookArms {
  spread: number;
  back: number;
  vein: number;
  kink: number;
  hair: number;
}

/** Per feature, take the shipped number when its flag is on and the identity
 * when it is off, so one arm can be priced without the others. */
export function bladeLookFor(a: BladeLookArms): BladeLook {
  const on = (flag: number, v: number, off: number): number => (flag >= 1 ? v : off);
  const v = BLADE_LOOK_V1;
  const o = BLADE_LOOK_OFF;
  return {
    lightK: on(a.spread, v.lightK, o.lightK),
    hueK: on(a.spread, v.hueK, o.hueK),
    backPow: v.backPow,
    backGain: on(a.back, v.backGain, o.backGain),
    backTip: v.backTip,
    veinRidges: v.veinRidges,
    veinAmp: on(a.vein, v.veinAmp, o.veinAmp),
    kinkM: on(a.kink, v.kinkM, o.kinkM),
    // FIX.2: the threshold is part of the feature, so the identity record must carry its
    // own - with the arm off the returned record is BLADE_LOOK_OFF in EVERY field, which
    // is what the identity test pins.
    hairPx: on(a.hair, v.hairPx, o.hairPx),
    hairFade: on(a.hair, v.hairFade, o.hairFade)
  };
}

/** Arm selector: `?gCrease>=1` turns the crease on, 0/junk leaves it off. */
export function creaseArm(gCrease: number): BladeCrease | null {
  return gCrease >= 1 ? CREASE_V1 : null;
}
