/* ptWind.ts - per-branch wind response of TreeGen woody plants (user 12-18).
 * Purpose: the material side of veg/pt/branchWind.ts. A vertex moves by
 *   limb:  limbK x limbArm(m) x strength x (0.7 + 0.5 sin(t x limbRate x jit + phase))
 *   twig:  twigK x twigArm(m) x strength x (same form at twigRate) + a crosswind wobble
 * where an arm is t^2 x branch length (branchWind.ts) - the forb stem rule
 * (config/forbs.ts sway: 0.7 + 0.5 sin, per-stem amp/rate/direction jitter).
 * trunk scales TreeGen's old whole-plant height bend (0 = trunk/stems stand still).
 * Units: K = metres of tip travel per metre of arm at strength 1; rates rad/s.
 * How to change safely: one number per line; the oak runs strength 0.5, ground plants
 * GROUND_SWAY (perMps x mean wind m/s, 0.6 at the 6 m/s default). */
import { FORBS_V1 } from './forbs';

export interface PtBranchWind {
  readonly trunk: number;
  readonly limbK: number;
  readonly twigK: number;
  readonly limbRate: number;
  readonly twigRate: number;
  /** per-branch spread: amplitude 1+-half, rate 1+-half, bend direction +-half (rad) */
  readonly ampJit: number;
  readonly rateJit: number;
  readonly dirJitRad: number;
  /** crosswind share of the twig swing (0 = only along the wind) */
  readonly cross: number;
}

/** Oak (user 12-18 "oak tree got no wind at all ... use treegen movement"): TreeGen's
 *  skin-motion bends a branch bone by (gust ~0.48) x strength x flex (~0.9) x 0.16 rad per
 *  segment, ~0.05 x limb length at the tip at strength 0.5. Here: 8 m limb ~0.27 m mean lean
 *  +-0.19 m swing, a 2 m twig ~0.14 m more; trunk still (user: "sway only for small branch
 *  and leaf"). Was 0.012/0.02 (5 cm on an 8 m limb: read as no wind). */
export const PT_OAK_WIND: PtBranchWind = {
  trunk: 0, limbK: 0.12, twigK: 0.25, limbRate: 1.1, twigRate: 2.3,
  ampJit: 0.5, rateJit: 0.35, dirJitRad: 0.6, cross: 0.35
};

/** Woody ground plants (birch scrub, juniper): every stem swings like a forb stem of its
 *  length - K 0.5 = forbBend's stem height / 2 - at strength perMps x wind m/s (6 m/s ->
 *  0.6): a 0.8 m stem leans ~0.17 m +-0.12 m. Was 0.11 at strength <= 0.35 (~3 cm). */
export const PT_BUSH_WIND: PtBranchWind = {
  trunk: 0, limbK: 0.5, twigK: 0.5, limbRate: 1.8, twigRate: 2.6,
  ampJit: 0.5, rateJit: 0.35, dirJitRad: 0.6, cross: 0.35
};

/** Plants without branch data (flowers, ferns, grasses): ptMaterials forbBend. */
export interface PtForbSway {
  readonly rateRadPerS: number;
  readonly ampJit: number;
  readonly rateJit: number;
  readonly dirJitRad: number;
  /** tip offset x (1 + gustK x the material's gust wave) - the forb's windAt gust share */
  readonly gustK: number;
}

/** Our original flowers' numbers, not a copy (config/forbs.ts sway; gustK = config/wind.ts
 *  gustAmp 0.5). The ground system passes strength = FORBS_V1.sway.perMps x mean wind. */
export const PT_FORB_SWAY: PtForbSway = {
  rateRadPerS: FORBS_V1.sway.rateRadPerS, ampJit: FORBS_V1.sway.ampJit,
  rateJit: FORBS_V1.sway.rateJit, dirJitRad: FORBS_V1.sway.dirJitRad, gustK: 0.5
};

/** Oak leaf flutter (TreeGen wind.js per-leaf tremble, 1 = theirs). user 12-18 asked for
 *  TreeGen's leaf movement back; it was 0 after "flashing" (8-15 rad/s along the card
 *  normal), so it returns at 0.6 - raise toward 1 if the leaves read still. */
export const PT_OAK_FLUTTER = 0.6;

/** Oak branch strength per m/s of mean wind: 0.5 (TreeGen's default look) at the
 *  6 m/s default (config/wind.ts speedMps), so the oak and the ground plants read one wind. */
export const PT_OAK_STRENGTH_PER_MPS = 0.5 / 6;
