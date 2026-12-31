/* forbNearHeadYarrow.ts - the near-geometry YARROW head (docs/G12_REFERENCE_PASS.md
 * "Yarrow: the build brief"), round 2 = the four shape fixes + the photo's colour.
 * Purpose: every number that decides what a yarrow cluster looks like and how it is
 *   lit, in one place, read by BOTH the CPU template builder
 *   (render/veg/nearHeadYarrowGeometry.ts) and the shaders
 *   (shaders/forbHeadYarrow.vert/frag.glsl) as uniforms - the dandelion's rule: the
 *   builder and the shader run the same lines, so the unit test asserts the silhouette
 *   the render actually produces.
 * Round 1 (shape) got: countable 5-petal cards, lumpy lobes, one instanced draw.
 * Round 2 changes, each against a named measure from yar_top / yar_cluster:
 *   a. the florets were HALF the size they should be - the ref cluster is about 6.5
 *      floret diameters across, ours read about 13. floretDiam DOUBLED and the count
 *      kept, so the triangle count does not move (360 x 2 + pedicels = 870);
 *   b. the plant was one heart-shaped blob. The domes now sit at FIXED azimuths -
 *      the big one on the axis on top, two smaller ones lower at 225 and 315 deg, the
 *      two extras at 45 and 135 - and are pushed apart by domeSpread, about 0.8 of a
 *      dome diameter, so green and stalks show between the lobes as in yar_top;
 *   c. most cards were edge-on and read as slivers. A floret's normal is now MIXED
 *      toward the camera by floretFace: 0 is the dome's own normal (round 1), 1 is a
 *      billboard; 0.45 keeps each dome's convexity and still makes the florets
 *      countable from any angle;
 *   d. the paint is the photo's, not grey. Every colour below is LINEAR light,
 *      converted from the photo's sRGB median (the pairs are in docs/TUNING.md):
 *      petal (225,219,184) with a light end (239,239,222) and a shaded end
 *      (127,129,85); a cream centre (226,210,169) with tan beads' seams (195,177,130)
 *      and lit cream (243,230,192) - cream with tan seams, never orange; stalks
 *      (90,104,39), because the shared forb stem green reads lime; and the deep
 *      shade of the gaps and the cluster core (98,94,31). Rim florets darker + cooler.
 * Inputs: none (a plain typed constant).
 * Outputs: NEAR_HEAD_YARROW_V1 and NearHeadYarrowConfig.
 * Invariants: florets x 2 tris + the pedicels stay ONE instanced draw and well under
 *   the dandelion's 2,530; the under layer at underRadiusFrac plugs the holes (a
 *   cluster you can see the studio through is the round-1 failure); no RNG - the
 *   sin/fract hash the shader uses drives every "random" number, so the template, the
 *   test and the render agree exactly.
 * How to change safely: a number here moves the builder, both shaders and the test
 *   together; re-shoot `STRAND_LAB_QUERY=plant=yarrow tools/lab_shots.sh` and read
 *   bench/review/yar_cluster_vs_ref.png. */

/** one constant per species, as config/forbNearHeadDandelion.ts does */
export interface NearHeadYarrowConfig {
  /* ---- the domes (brief point 1, round 2b) ---- */
  /** domes baked into the template; a plant keeps domeCount[0]..[1] of them */
  readonly bakedDomes: number;
  readonly domeCount: readonly [number, number];
  /** the biggest dome's radius / the head radius, and the smallest's */
  readonly domeRKBig: number;
  readonly domeRKSmall: number;
  /** how tall a dome is: z = r * domeFlat (1 = hemisphere) */
  readonly domeFlat: number;
  /** how far a side dome's centre sits off the axis - about 0.8 dome diameters, so a
   * real gap of green and stalk shows between the lobes */
  readonly domeSpread: number;
  /** how far the big dome rises above the side ones, head-radius units */
  readonly domeLift: number;
  /** how much lower the side domes sit than the axis, head-radius units */
  readonly domeSink: number;
  /** the dome's own angular reach: florets stop at phiMaxDeg from its apex */
  readonly phiMaxDeg: number;
  /* ---- the florets (brief points 2 and 3, round 2a and 2c) ---- */
  /** florets per plant, top layer + under layer together (360 x 2 tris = 720) */
  readonly florets: number;
  /** the share of `florets` that is the DARKER under layer */
  readonly underFrac: number;
  /** the under layer's dome radius as a share of the top layer's: 0.9 plugs the
   * holes; round 1's 0.78 let the studio's green show straight through */
  readonly underRadiusFrac: number;
  /** a floret's own diameter, head-radius units: 2 * domeRKSmall / 6.5 */
  readonly floretDiam: number;
  /** where the rim starts (share of phiMax) - past it florets part and hang out */
  readonly rimFrom: number;
  /** how far a rim floret moves OUT, head-radius units, so green shows between them */
  readonly rimGap: number;
  /** how far a rim floret DROPS, head-radius units - the POSITION only, never the
   * normal, which is what left round 1 with a fringe of edge-on slivers */
  readonly rimDrop: number;
  /** the rim floret's lean out and down, degrees */
  readonly rimDroopDeg: number;
  /** how far a card's normal is mixed toward the camera (0 dome normal, 1 billboard) */
  readonly floretFace: number;
  /** petals per floret: petalCount[0] .. [1], hashed; the SDF reads it per card */
  readonly petalCount: readonly [number, number];
  /** the tan centre's diameter as a share of the floret (brief: about 45 %) */
  readonly centreFrac: number;
  /** the beads' rings across the centre (the brief counts 15-25 beads per floret) */
  readonly beadRings: number;
  /** the seam darkening between beads, multiplied into the centre */
  readonly beadSeam: number;
  /** the floor on the petal edge's screen-space derivative, in SDF units (the card is
   * 2 units across). It exists so a tiny card does not snap the iso-line onto pixel
   * edges, but round 2's 0.02 was 5 % of the card: every foreshortened floret came
   * through as a SOLID square, which is what read as flat olive plates in the gaps.
   * 0.004 is the smallest band that still stops the shimmer. */
  readonly aaFloor: number;
  /** how far a petal's colour is held toward the photo's LIGHT end (239,239,222).
   * Measured on the GAME plate (bench/review/plates2/yar_game.png, ?flowerLab=1, the
   * lab under-reads the sun - the dandelion lesson): petal median (223,227,229),
   * brightest 20 % (230,231,227) against the photo's (239,239,222). The gap is a few
   * percent of lift, NOT a re-tune of the ramp's ends. */
  readonly petalHold: number;
  /** 1 = the under layer is carved as a SOLID disc instead of a petal, so overlapping
   * olive discs plug the shell: the brief's measure is that a dome must block most of
   * the view through it from any side, and petal-carved under cards left the gaps. */
  readonly underSolid: number;
  /* THE FORK (brief 4, off yar_stem): the stalks do NOT radiate from one point under
   * the cluster - that made an umbrella. Each dome has ONE stalk whose foot sits ON
   * THE STEM AXIS at z = -(stalkFootZ + stalkFootPerDome x k), so the forks spread
   * DOWN the stem like the photo's, and it rises to a point stalkUnderFrac x rk BELOW
   * that dome's centre, at stalkRunFrac of the way out to it: with the numbers below
   * the run/rise is 0.25..0.55, i.e. 27..45 deg off vertical as the brief asks. From
   * that point, pedicelsPerDome THIN straps fan into the dome's underside. */
  readonly stalkWidth: number;
  readonly stalkSegs: number;
  readonly stalkFootZ: number;
  readonly stalkFootPerDome: number;
  readonly stalkUnderFrac: number;
  readonly stalkRunFrac: number;
  readonly underPedicelWidth: number;
  readonly underPedicelSegs: number;
  /** how far out (x rk) the thin straps reach inside the dome, and how far below its
   * centre they arrive - both keep them HIDDEN under the florets */
  readonly pedicelFanRk: number;
  readonly pedicelFanZ: number;

  /** how much the petal darkens toward the centre so white stays separate on white */
  readonly petalShade: number;
  /* ---- the stalks under the cluster (brief point 4) ---- */
  readonly pedicelsPerDome: number;
  readonly pedicelWidth: number;
  readonly pedicelSegs: number;
  /* ---- the per-plant spread, mean 0 ---- */
  readonly yawJitterRad: number;
  readonly posJitter: number;
  readonly rotJitterRad: number;
  readonly sizeJitter: number;
  /* ---- the hand-over with the far card ---- */
  readonly radiusM: number;
  readonly fadeFromM: number;
  readonly fadeToM: number;
  /* ---- the paint, LINEAR light (the photo's sRGB in the comment) ---- */
  /** petal mid, sRGB (225,219,184) */
  readonly petalCol: readonly [number, number, number];
  /** petal light end, sRGB (239,239,222) */
  readonly petalLightCol: readonly [number, number, number];
  /** petal shaded end, sRGB (127,129,85) */
  readonly petalShadeCol: readonly [number, number, number];
  /** floret centre, cream, sRGB (226,210,169) */
  readonly centreCol: readonly [number, number, number];
  /** the beads' tan seams, sRGB (195,177,130) */
  readonly centreSeamCol: readonly [number, number, number];
  /** the beads' lit cream, sRGB (243,230,192) */
  readonly centreLightCol: readonly [number, number, number];
  /** the stalks, sRGB (90,104,39) - the shared forb green reads lime on this plant */
  readonly stemCol: readonly [number, number, number];
  /** the deep shade of the gaps and the cluster core, sRGB (98,94,31) */
  readonly deepShadeCol: readonly [number, number, number];
  /** rim darkening, and the cool pull added there */
  readonly rimDark: number;
  readonly rimCool: number;
  /** how far a floret near the axis goes to deepShadeCol (the core's deep shade) */
  readonly coreShade: number;
  /** how far the under layer becomes deepShadeCol, and its own brightness */
  readonly underDeep: number;
  readonly underShade: number;
  /** the diffuse floor: a floret turned away keeps colour instead of going black.
   * 0.75, not 0.4 - the dark END of the petal is petalShadeCol, so this multiplier
   * only shapes the light; a low floor here doubles down on the dark. */
  readonly shadeFloor: number;
  /** the hemisphere ambient's gain (the role the dandelion's uEdge.w plays) */
  readonly ambGain: number;
}

export const NEAR_HEAD_YARROW_V1: NearHeadYarrowConfig = {
  bakedDomes: 5,
  domeCount: [3, 5],
  domeRKBig: 0.44,
  domeRKSmall: 0.24,
  domeFlat: 1.25,
  domeSpread: 0.46,
  domeLift: 0.3,
  domeSink: 0.16,
  phiMaxDeg: 66,

  /* 420: the count that covers a cap at the photo's floret size. 420 x 2 tris + 25
   * pedicel straps x 3 segments x 2 = 150 -> 990 tris, still under half the
   * dandelion's 2,530, and it stays ONE instanced draw. */
  florets: 560,
  /* 0.25: the under layer is the shade inside the gaps, so a quarter of the cards.
   * Round 2's olive plates were NOT the under layer - they were the scrambled aRK
   * stride painting florets with the stalk colour - so it comes back on. */
  underFrac: 0.3,
  underRadiusFrac: 0.85,
  /* 0.075, from the brief's own measure: a SMALL dome is 2 * domeRKSmall = 0.48 head
   * units across and the photo counts about 6.5 florets there, so one floret is
   * 0.48 / 6.5 = 0.074. Round 2's 0.185 gave the small dome 2.6 florets across (the
   * cauliflower) and the big one 11 - the plate was one lump of cream, not a cluster.
   * yarrowFloretsAcross() in the test is the number that keeps this honest. */
  floretDiam: 0.095,
  rimFrom: 0.55,
  rimGap: 0.026,
  rimDrop: 0.035,
  rimDroopDeg: 18,
  floretFace: 0.3,

  petalCount: [4, 6],
  centreFrac: 0.34,
  beadRings: 2,
  beadSeam: 0.35,
  aaFloor: 0.004,
  petalHold: 0.45,
  underSolid: 1,
  stalkWidth: 0.03,
  stalkSegs: 4,
  stalkFootZ: 0.35,
  stalkFootPerDome: 0.3,
  stalkUnderFrac: 0.6,
  stalkRunFrac: 0.55,
  underPedicelWidth: 0.012,
  underPedicelSegs: 2,
  pedicelFanRk: 0.55,
  pedicelFanZ: 0.35,
  petalShade: 0.22,

  pedicelsPerDome: 5,
  pedicelWidth: 0.022,
  pedicelSegs: 3,

  yawJitterRad: 0.9,
  posJitter: 0.012,
  rotJitterRad: 1.1,
  sizeJitter: 0.22,

  radiusM: 5.6,
  fadeFromM: 5.0,
  fadeToM: 5.6,

  petalCol: [0.753, 0.708, 0.479],
  petalLightCol: [0.863, 0.863, 0.73],
  petalShadeCol: [0.212, 0.22, 0.091],
  centreCol: [0.761, 0.644, 0.397],
  centreSeamCol: [0.546, 0.44, 0.223],
  centreLightCol: [0.896, 0.791, 0.527],
  stemCol: [0.102, 0.138, 0.02],
  deepShadeCol: [0.122, 0.112, 0.014],

  rimDark: 0.78,
  rimCool: 0.06,
  coreShade: 0.28,
  underDeep: 0.5,
  underShade: 0.6,
  shadeFloor: 0.75,
  ambGain: 1.0
};
