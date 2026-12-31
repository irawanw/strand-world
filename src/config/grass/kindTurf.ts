/* kindTurf.ts - the short thin turf kind inside ~8 m (the gaps at the feet).
 * One GrassKindTuning block of GRASS_V1 (config/grass.ts); every field is
 * documented on the GrassKindTuning interface in config/grass/grassTypes.ts. */
import type { GrassKindTuning } from './grassTypes';

export const TURF_KIND: GrassKindTuning = {
  /* 6 400 slots / 64 m^2 = 100/m^2; the keep chain leaves ~0.8 of them and
   * 3 fans = ~240-300 blades/m^2 inside r0 8 m (target +300-400/m^2, and
   * the triangle bill stays ~450 k, not 720 k). */
  bladesNear: 6400,
  // r0 = 0.75 x 10.7 = 8 m: patches are DRAVEN only inside 8 m; blades past
  // it are killed by the farM 8 / fadeM 2.5 dissolve, so the ring's edge is
  // a fade, never a pop line.
  tiers: [{ distM: 10.7, blades: 6400 }],
  farM: 8,
  fadeM: 2.5,
  heightMinM: 0.06,
  heightMaxM: 0.15,
  heightExp: 1.5,
  widthMinM: 0.003,
  widthMaxM: 0.005,
  // R3 CP3.1: the REAL-only rows carry their live row's gain (see kindGrass.ts).
  densityByLayer: {
    grass_ground: 1,
    forest_floor: 0.6,
    dirt: 0.15,
    sand: 0.05,
    meadow_thatch: 1,
    forest_litter: 0.6,
    scree: 0,
  },
  qualityAtDensity: 0.25,
  qualityFloor: 0.2,
  sparseHeightGain: 0,
  slopeRampDeg: 15,
  slopeMaxDeg: 35,
  widthBoostMax: 1.4,
  rootShade: 0.85,
  tipShade: 1.0, // tips less pale
  midribGain: 1.04, // softer fold
  bladeEdgeShade: 0.8,
  rootAo: 0.45,
  dryMix: 0.1, // width/tip only (see the blade kind)
  dryYellowTint: 0.35,
  dryFieldMax: 0.55,
  colourGain: 0.9,
  grainAsset: '',
  grainTileM: 0.6,
  lushColour: [0.027, 0.093, 0.021], // - same as the carpet
  tipColour: [0.17, 0.23, 0.062], // -8 % value - less pale tip
  strawColour: [0.2, 0.165, 0.085],
  groundPull: 0.15,
  translucency: 0.5,
  specular: 0.06,
  droop: [0.05, 0.12], // short turf barely bends
  faceYawBlend: 0.5,
  tipTaperFrom: 0.5,
  hueCurvGain: 6,
  groundNormalMix: 0.6,
  windSin: 0.01,
  windGust: 0.04,
  phaseJitter: 0.3,
  swayRateRadPerS: 2.2,
  curl: 0.12,
  minPxWidth: 1.5,
  clumpRange: [0.4, 1.6],
  tussockShare: 0, // all carpet: no pull, no empty cells, no dome slots
  clumpCellM: 0.9,
  clumpPull: 0.5,
  clumpJitter: 1,
  clumpEmpty: 0.12,
  clumpSize: [0.6, 1.6],
  clumpHeight: [0.8, 1.5],
  carpetHeight: [0.7, 1.0], // 4-15 cm after the height range
  carpetWidth: [0.003, 0.005],
  carpetBend: [0.3, 0.5],
  tuftRootDark: 0.5,
  carpetRootDark: 0.58, // the inner ring is all carpet
  clumpLeanRad: 0.16,
  crossShare: 0,
  crossLeanDeg: [0, 0],
  clumpHue: 0.5,
  fieldScaleM: 14,
  fieldDens: [0.6, 1.25], // same global dip raise
  carpetDensFloor: 1.2, // tops up sparse grass splat (see grass kind)
  fieldHeight: [0.85, 1.15],
  tallStemShare: 0, // the inner ring is turf only: no stems, no seed heads
  tallStemGain: 2,
  seedStemShare: 0,
  seedStemHeight: 1.6,
  seedStemWidth: 0.45,
  seedTipFrom: 0.85,
  leafRootFrac: [0.35, 0.55],
  leafLeanDeg: [30, 50],
  leafLength: [0.25, 0.4],
  leafWidth: 0.7,
  leafDroop: 0.12,
  tipFade: [0.82, 1.25],
  heightCeilM: 0.2,
  widthTallFromM: 0.35,
  widthTallScale: 0.7
};
