/* pine.ts - OAK3-N5 PROOF that the same stages grow another kind from rows alone:
 * excurrent (apical dominance never relaxes), a conical silhouette, steep whorled limbs and
 * needle blades in fascicles of 2. No new stage, no pine-named branch in growth code. */
import { SOTM_ROW_V1 } from '../heroRow';
import { OAK_LAB_LEAF } from '../../oakLab';
import type { SpeciesRow } from './broadleaf';
import type { PhenologyKey, PhenologyRow } from '../phenology';

const evergreen: readonly PhenologyKey[] = [
  { doy: 20, leafFrac: 1, sizeFrac: 0.95, green: [0.62, 0.8, 0.5], greenVar: 0.08, turnFrac: 0, turned: [0.6, 0.75, 0.45] },
  { doy: 200, leafFrac: 1, sizeFrac: 1, green: [0.58, 0.78, 0.46], greenVar: 0.08, turnFrac: 0, turned: [0.6, 0.75, 0.45] },
  { doy: 365, leafFrac: 1, sizeFrac: 0.95, green: [0.62, 0.8, 0.5], greenVar: 0.08, turnFrac: 0, turned: [0.6, 0.75, 0.45] },
];
const PHENOLOGY: PhenologyRow = { keys: evergreen, marcescence: 0 };

export const CONIFER_SPECIES: SpeciesRow = {
  growth: {
    ...SOTM_ROW_V1,
    lambda: { byOrder: [0.92, 0.72, 0.68, 0.65], decurrentFromYear: 999, lateLambda0: 0.92 },
    // Excurrent leader: no sympodial abort on the trunk, strong upward gravitropism, no bend.
    apicalAbortP: [0, 0, 0.1, 0.2, 0.3],
    eta: [-0.7, -0.1, 0.02, 0.08],
    xiByOrder: [0.05, 0.15, 0.15, 0.15],
    gravityBendingStrength: 0.1,
    gravityBendingByOrder: [0, 0.08, 0.1, 0.1],
    postureCorrectDegPerYear: 1.6,
    internodeM: [0.16, 0.13, 0.11, 0.1],
    branchAngleDeg: [82, 78, 74, 70],
    minInsertionDeg: [55, 50, 45, 45],
    // A conifer has no clustered oak crown: a plain conical marker cloud and no shell lobes.
    clumps: undefined,
    envelope: { heightM: 12, splitFrac: 0.08, widestFrac: 0.85, widestAtFrac: 0.12, topSpanFrac: 0.03, topFlatFrac: 0.12, baseSpanFrac: 0.9, lobeAmp: undefined },
    markersFull: 26000, shellShare: 0.5, shedRatio: 0.32,
    lowBranchPruningFactor: 0.12,
    // N5d: whorl code is generic and NaN-safe, but extending the leader with short whorl
    // internodes re-crooks the trunk. Disabled until the whorl buds attach as LATERALS, not main.
    whorl: undefined,
    leaf: {
      ...SOTM_ROW_V1.leaf,
      perShootTip: [70, 100], perNode: [25, 40], sizeM: 0.13, lastYears: 3, minOrder: 2,
      phyllotaxisDeg: 137.5, petioleM: 0.004, petioleDeg: 50, droopDeg: 18,
      shadeCount: 0.3, tipSkip: 0.1, normalBend: 0.4,
    },
  },
  blade: {
    ...OAK_LAB_LEAF,
    outline: 'needle', fascicles: 2,
    lobes: 0, trough: 1, lobeRound: 1,
    widthRatio: 0.02, envelope: 0.7, leafM: 0.13, // 2 mm wide x 13 cm long fascicle
    samples: 12, midSamples: 8, farSamples: 3, macroSamples: 16,
    veinRelief: 0, nearTrough: 1,
  },
  phenology: PHENOLOGY,
  barkTint: [0.9, 0.72, 0.58],
};
