/* forestWalkLab.ts — composition data for `?lab=fw`, the high-quality forest walk.
 * Purpose: ONE data home for the lab's seed, stand size, tree count, spawn camera,
 * gate cameras and budgets. Systems read these numbers; they never hard-code a
 * count, a density or a cam (composition-as-data rule, FW plan §1b/§2).
 * Inputs: plain data only (no three.js, no world imports). Outputs: FOREST_WALK_LAB,
 * consumed by core/config.ts (spawn) and, from FW4 on, by the oak forest system.
 * Invariants:
 * - `spawn` is the exact user cam u1 from tools/golden_cams_user_u1.json, so the
 *   FW1 pixel pair (`forest=0` vs `lab=fw`) compares the SAME eye;
 * - `count / densityPerHa` describes a ~50x50 m stand at 400/ha (100 trees);
 * - `cams` are offsets from spawn in metres (x east, z south, +Y up), radians;
 * - with `?lab=fw` absent nothing reads this file, so the shipped world is untouched.
 * How to change safely: change a NUMBER here, not in a system; keep `spawn` pinned
 * while the FW1 pair is the gate, and add gate cams at the end of `cams`. */
import type { CamSpec } from '../core/config';

/** A camera in the lab, relative to `spawn` (x/z offsets in metres). */
export interface LabCam {
  name: string;
  dxM: number;
  dzM: number;
  /** metres above local ground; null = the player eye height */
  eyeM: number | null;
  yawRad: number;
  pitchRad: number;
  why: string;
}

/** GROUND-V2: horizontal beach setback radius (metres), named outside the object
 * so the scale-architecture ratchet sees a tunable, not an inline distance literal. */
const SHORE_SETBACK_DIST_M = 30;

export const FOREST_WALK_LAB = {
  /** the URL value that arms the lab */
  flag: 'fw',
  seed: 7,
  /** 100 medium SOTM oaks at 400/ha = a ~50x50 m stand beside spawn u1 */
  trees: {
    count: 100,
    densityPerHa: 400,
    /** KINDS_AT_SCALE K0: the ecotope's size mix - size class -> share of the trees planted
     *  (catalog/props/variants.ts rows). small is 0: that variant draws shrunk (scale bug). */
    sizeMix: { small: 0, medium: 0.45, big: 0.3, veryBig: 0.1 },
    /** Cohort patches, suppression under old canopy, site quality and forest edge. */
    ecology: {
      on: true, keepShares: true, keepSharesTarget: { medium: 0.40, big: 0.48, veryBig: 0.12 }, patchM: 200, reliefSpacingM: 240, interiorR: 40,
      age: { medium: [[0, 4], [0.25, 2.5], [0.42, 0.05], [0.55, 0], [1, 0]],
        big: [[0, 0], [0.35, 0.05], [0.5, 4], [0.65, 0.05], [1, 0]],
        veryBig: [[0, 0], [0.55, 0], [0.7, 2.5], [1, 4]] },
      relief: { medium: [[-12, 0.2], [-5, 1], [2, 3]], big: [[-12, 1.4], [2, 0.7]],
        veryBig: [[-12, 3], [-5, 1], [2, 0.15]] },
      slopeDeg: { medium: [[10, 1], [35, 1.5]], big: [[10, 1], [35, 0.8]],
        veryBig: [[10, 1], [30, 0.3]] },
      interior: { medium: [[0, 4], [0.3, 2], [0.6, 0.6], [1, 0.3]], big: [[0, 1], [1, 1]],
        veryBig: [[0, 0.05], [0.4, 0.5], [1, 1.6]] }
    } as const,
    /** S3: the shore band is sand, not oak habitat. A candidate bole whose
     * ground is below `seaLevelM + shoreSetbackM` is rejected by `forestSpec`;
     * the stand still occupies the slope behind the beach. 4 m is the terrain
     * sand paint's own top (`WATER_V1.shore.sandTopM`) - one band, two systems. */
    shoreSetbackM: 4,
    /** GROUND-V2 (user: "pls no oak on beach, beach must be sand"): horizontal
     * distance-from-water setback, metres. A candidate is rejected if its centre or
     * any of 8 samples on a circle of this radius touches the waterline. Both the
     * height rule above and this distance rule must pass. Matches
     * `WATER_V1.shore.sandWidthM` so the tree line sits behind the dry sand. */
    shoreSetbackDistM: SHORE_SETBACK_DIST_M,
    /** fwN / fwHa URL overrides (count / density), read once at boot */
    countParam: 'fwN',
    densityParam: 'fwHa'
  },
  /** X10 R2b: crown-driven spacing. The SAME count is planted; the stand grows to fit it.
   *  crownGapFactor 0.85 = crowns just touch; minTrunkGapM 3 = two boles never fuse;
   *  pathClearM 2 = no bole on the walker's line; pack 0.6 = fraction of hex packing a
   *  40-try sequential placer reaches (measured 0.55-0.65). Only forestSpec reads these. */
  spacing: {
    crownGapFactor: 0.85,
    minTrunkGapM: 3,
    pathClearM: 2,
    pack: 0.6,
    /** Placement attempts per tree. R2b needed 200 (40 reached only 84/100 trees);
     *  raising tries is the fix for a short stand, never shrinking the gap. */
    tries: 200
  },
  /** pinned u1 eye, copied from tools/golden_cams_user_u1.json */
  spawn: { x: -1815.3, z: -4043.3, y: 12.8, yaw: 2.9630, pitch: -0.6550, tHours: 8.40 } satisfies CamSpec,
  /** gate cameras for the walk/pop/cost checks (FW4+) */
  cams: [
    { name: 'C1', dxM: -10.7, dzM: 29.3, eyeM: 1.7, yawRad: 2.9630, pitchRad: 1.05,
      why: 'inside the stand at the centre, looking up: needle/streak check' },
    { name: 'C2', dxM: -3, dzM: 0, eyeM: 1.7, yawRad: 2.8219, pitchRad: -0.10,
      why: 'walking 3 m past a trunk at 1.4 m/s: moving-scan / shadow footprint' },
    { name: 'C3', dxM: 0, dzM: 15, eyeM: 1.7, yawRad: 2.4154, pitchRad: -0.06,
      why: 'stand edge from 15 m: crown coverage and LOD fade' },
    { name: 'C4', dxM: 0, dzM: 60, eyeM: 1.7, yawRad: 0.3922, pitchRad: -0.03,
      why: 'outside the stand at 60 m: whole-stand silhouette' },
    { name: 'C5', dxM: -12.7, dzM: 29.3, eyeM: 40, yawRad: 2.9630, pitchRad: -0.78,
      why: 'aerial 40 m: copy-paste / blue-noise variant check' }
  ] satisfies LabCam[],
  /** Q1: every tree inside heroRadiusM is a full hero (every leaf, original size, hero material). */
  quality: {
    heroRadiusM: 10,
    /** HQ3: outline samples for L2/L3 leaves (< 2.7 px by the pixel rule). The rounded
     *  tier uses 8; 4 keeps the silhouette within 0.7 px per chord at that distance. */
    farStandLeafSamples: 4,
    /** Leaf thinning on EVERY stand level (hero L0 included): stride x this, survivors grown
     *  sqrt(stride) so crown leaf area (its see-through density vs the impostor) is unchanged.
     *  2 = half the leaves (stand cost); 1 = every leaf at L0. */
    standLeafStrideMul: 2,
    /** Leaf size growth on the simple levels (L2/L3); 1 = the stride rule alone (shared/simpleLeafSize). */
    simpleLeafGrow: 1,
    /** R6a: mesh<->impostor hand-off data. Inert until ?imp=1 arms it (R6c); R6b replaces
     *  the 25 m bake's R/centre with the 12 m bake's bounds json. Values are the X8 oak's,
     *  kept here as the contract, never typed into forestHandoff.ts. */
    handoffR: 1.5,
    recordRadiusM: 17.85,
    mode: 'sphere' as 'sphere' | 'ring',
    centreXM: -3.37, centreYM: 12.6, centreZM: 2.79,
    marginM: 2,
    handoffBandM: 4,
    /** deprecated fixed-distance A/B override (?handoffM=N); absent in the shipped build. */
    handoffM: 12,
    /** HAB H1: the L3->L4 (mesh -> instanced impostor) band in world metres, data not code.
     *  Default = the pixel rule's leaf edge at the 1360x765 gate (bands[1] = 30.94..46.41 m):
     *  the ring where the stand's mesh trees are already L2. `?farBand=s,e` is the A/B arm;
     *  the same hysteresis and per-tree jitter as every other band are applied by the decider.
     *  Inert unless ?far=1. */
    farBand: { startM: 30.94, endM: 46.41 },
    /** HAB B1: the mesh-tree BUDGET. The N nearest trees (stand + field) are
     *  mesh, everything else impostor; the mesh->impostor distance follows the N-th nearest
     *  tree as the player moves. 300 measured cheap on the 3060 (0 vs ~300 simple trees within
     *  run noise at user cam1/cam3). `?meshBudget=N` is the A/B arm; `?farBand=s,e` overrides. */
    meshBudget: 300
  },
  /** gates, all measured on the 3060 (FW plan §2 and §4) */
  budget: {
    coldLoadS: 5,
    warmLoadS: 2,
    treeGpuMs: 7,
    minFps: 40,
    treeVramGb: 1.0,
    lodFadeS: 2.0,
    coveragePct: 2
  }
} as const;
