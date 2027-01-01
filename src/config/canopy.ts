/* canopy.ts - FLY CP4: crown depth light for the PT tree (T1 dome + self-shade, T2 saturation,
 * T4 crown-on-crown crease). Data only, plus the one read-once `?canopy=0` A/B arm.
 * Measurements behind the numbers: the far crown texel normal is the leaf-card average (a
 * flat carpet at 1 km), so the relight blends it toward the crown's own dome direction, more
 * strongly with view distance; the lower crown darkens under the upper leaves.
 * How to change safely: crownHalfM / crownCyM are measured from the live PT tree's L2 bake
 * bounds (12 m build -> 25 m bake scale 25/12): leaf bbox y 2.33..12.64 m at 12 m = 4.85..
 * 26.33 m at 25 m -> half-height 10.74 m; the impostor instance origin is the union bbox
 * centre y 6.32 m (mesh local) and the mesh uses the same centre. */
import { urlParam } from '../core/urlQuery';

export interface CanopyTuning {
  /** Crown dome normal weight at the near handoff distance (0 = keep the baked texel normal). */
  readonly domeK: number;
  /** Dome weight far away, where leaf grain has averaged out and only the dome reads. */
  readonly domeKFar: number;
  /** View-distance band (m, view Z) over which domeK ramps to domeKFar. */
  readonly domeKFarM: readonly [number, number];
  /** PT crown half-height in the impostor bake space (25 m reference), metres. */
  readonly crownHalfM: number;
  /** Mesh-local crown centre height at the 12 m build (the impostor instance origin height). */
  readonly crownCyM: number;
  /** Lower-crown self-shade factor (1 = none). */
  readonly lowAO: number;
  /** Mesh inner-crown shade (user 12-29 "keep shading each tree so its not jumbled together"):
   *  leaves at r = |p - crown centre| / crown half-height <= innerAOR[0] get innerAO, ramping
   *  to 1 at innerAOR[1]. The impostor carries this depth in its bake; the mesh had none
   *  (near-crown dark<45 9 % mesh vs 15 % impostor). */
  readonly innerAO: number;
  readonly innerAOR: readonly [number, number];
  /** R-T1: the crown's cascade lookup starts this far TOWARD THE SUN (m). A shell leaf then
   *  escapes its own neighbours (the 40-160 m map has ~20 cm texels, 4x a leaf), while a leaf
   *  deeper in the crown than this, and any crown in another crown's shade, stays shaded. */
  readonly sunShadowLiftM: number;
  /** R-T2: a crown that hides the sun from the ground under it also hides most of the SKY
   *  there, so the ambient fill under a cast shadow drops too: ambient x (1 - k x (1 - sun)).
   *  sun = the cascade coverage after its strength (0.2 in full shade at strength 0.8), so
   *  k 0.45 leaves 64 % of the sky fill in full shade. Ground + grass only. 0 = old look. */
  readonly castShadeSkyOcc: number;
  /** Saturation gain around luma on the lit colour (1 = unchanged). */
  readonly satGain: number;
  /** Brightness multiplier on the lit canopy colour, applied to mesh and impostor alike
   *  (keeps the 60 m mesh-vs-impostor luma match). 1 = unchanged. */
  readonly gain: number;
  /** Sky-colour shade floor on the leaf sides facing away from the sun (same term on mesh and
   *  impostor, derived from the lit leaf colour): keeps the dark side readable without flattening
   *  the crown dome contrast. */
  readonly fill: number;
  /** Crown-on-crown crease shade strength on the lower crown edge from the far-shade map. */
  readonly creaseK: number;
  /** Share of a leaf's shine the crown keeps. The dome normal turns all leaves one way; seen towards the sun they
   *  would mirror it together and paint the crown white, where real ones point everywhere. Mesh and impostor alike. */
  readonly glint: number;
}

/** ?crownAO=low,inner,r0 (debug A/B of the mesh crown shade); defaults otherwise. */
function crownAoParam(i: number, d: number): number {
  const v = Number((urlParam('crownAO') ?? '').split(',')[i] ?? NaN);
  return Number.isFinite(v) && v > 0 ? v : d;
}
export const CANOPY_V1: CanopyTuning = {
  domeK: 0.55,
  domeKFar: 0.85,
  domeKFarM: [150, 600],
  crownHalfM: 10.74,
  crownCyM: 6.32,
  lowAO: crownAoParam(0, 0.55),
  innerAO: crownAoParam(1, 0.6),
  innerAOR: [crownAoParam(2, 0.35), 1.0],
  sunShadowLiftM: Number(urlParam('sunLift') ?? 1.5),
  castShadeSkyOcc: 0.45,
  satGain: 1.20,
  gain: 1.25,
  fill: 0.45,
  creaseK: 0.8,
  glint: 0.15
};

/** `?canopy=0` = A/B off (all canopy terms identity). Read once per page. */
export function canopyOn(): boolean {
  return urlParam('canopy') !== '0';
}

/** Per-tree crown colour (user 12-29: green-yellow-grey variety, only a SLIGHT difference
 *  ("too colorful" on the first 0.16/0.2 set), and the impostor IDENTICAL). One value per
 *  tree from its yaw (carried by both the mesh instance matrix and the impostor iYaw), so a
 *  tree keeps its colour across the mesh <-> impostor handover. Leaf albedo
 *  x (1 + y*yellow + g*grey) x (1 + v*value), y, g in [0, 1] (0 = the plain green), v in
 *  [-1, 1]; R and G divided by their mean factor so the stand average stays put. yellow
 *  lifts R and drops B (yellow-green); grey lifts R and B and drops G (less saturated). value 0.13 (user 12-29: "keep shading
 *  each tree so its not jumbled together"): per-tree brightness keeps crowns apart. */
export const CROWN_TINT_V1 = {
  yellow: [0.07, 0.025, -0.08] as const,
  grey: [0.05, -0.03, 0.07] as const,
  value: 0.13
} as const;

/** The PT leaf grade on top of CANOPY_V1, read by the near mesh AND the far picture (setPtTreeFarLook).
 *  12-31: lift 1.75 / tint [1.85, 0.98, 1.4] only offset a bug - the sun map held every tree's proxy
 *  BOX, so all crowns stood in shade; with real crown depth those values gave yellow crowns.
 *  ?meshLift=<f> / ?meshSat=<f> / ?meshTint=r,g,b re-measure (both sides follow). */
export const MESH_LEAF_V1 = ((): { lift: number; sat: number; tint: [number, number, number] } => {
  const sat = Number(urlParam('meshSat') ?? NaN);
  const v = (urlParam('meshTint') ?? '').split(',').map(Number);
  return {
    lift: Number(urlParam('meshLift') ?? 1.25),
    sat: Number.isFinite(sat) && sat >= 0 ? sat : 0.9,
    tint: v.length === 3 && v.every(Number.isFinite) ? [v[0]!, v[1]!, v[2]!] : [1.3, 1, 1.15]
  };
})();

/** user 12-31: the far (impostor) crown's sun, on top of the same cascades the mesh reads.
 *  Past the cascades (splitM[2], 160 m) a crown shades itself: 2^(-density x path), path = the sun
 *  ray's way out of the crown sphere in crown radii, less freePath (the shell a leaf escapes).
 *  wood = bark albedo gain (the old 0.56 x canopy gain). Fit density to the cascades' crown luma at
 *  120-150 m, never to taste. */
export const FAR_CROWN_SUN_V1 = { density: 2, freePath: 0.3, wood: 0.7 } as const;
