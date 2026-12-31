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
  sunShadowLiftM: 1.5,
  castShadeSkyOcc: 0.45,
  satGain: 1.20,
  gain: 1.25,
  fill: 0.45,
  creaseK: 0.8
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

/** Mesh-only PT leaf grade on top of CANOPY_V1 (the impostor reads CANOPY_V1 alone).
 *  lift 1.75 / sat 0.9 (12-28): brings the sun-shadowed mesh crowns' luma to the impostors.
 *  tint (12-29, user "watermelon"): linear albedo multiplier that lands the mesh crown on its
 *  impostor's hue at the user tree cam (ptMeshM=0 vs 400): mesh R/G 0.64 -> 0.86 (impostor
 *  0.88), B/G 0.36 -> 0.42 (0.44), luma 86.5 vs 87.5. ?meshSat=<f> / ?meshTint=r,g,b re-measure. */
export const MESH_LEAF_V1 = ((): { lift: number; sat: number; tint: [number, number, number] } => {
  const sat = Number(urlParam('meshSat') ?? NaN);
  const v = (urlParam('meshTint') ?? '').split(',').map(Number);
  return {
    lift: 1.75,
    sat: Number.isFinite(sat) && sat >= 0 ? sat : 0.9,
    tint: v.length === 3 && v.every(Number.isFinite) ? [v[0]!, v[1]!, v[2]!] : [1.85, 0.98, 1.4]
  };
})();
