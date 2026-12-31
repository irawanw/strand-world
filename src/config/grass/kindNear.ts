/* kindNear.ts - the near-lattice kind (drawn only when nearWindow.enabled).
 * One GrassKindTuning block of GRASS_V1 (config/grass.ts); every field is
 * documented on the GrassKindTuning interface in config/grass/grassTypes.ts. */
import type { GrassKindTuning } from './grassTypes';

/* the near lattice's kind. Shape = the turf's (3 fans,
 * 3 segments); the population is its own: 69 696 slots in a 9.6 m
 * window (756/m^2 x 3 fans ~ 2270 blades/m^2), rankR0 = 0.75 x 2.8 = 2.1 m
 * (density tapers past the knee), and the vKeep dissolve ends at farM 4.5 <
 * windowM/2 = 4.8, so a slot that wraps is always invisible at the wrap.
 * `farT` is forced to 0 in the NEAR branch (every far
 * behaviour - straw tips, soil pull ramp, carpet floor fade - is a mid/far
 * distance effect the window never reaches). */
export const NEAR_KIND: GrassKindTuning = {
  /* 336^2 slots =
   * 1 200/m^2 at the eye (was 756 at 264^2); the ring step keeps its
   * 166/m^2 share. ~+1.7 ms GPU projected (B3 40k->69.7k ~1 ms, the 2x
   * tier cost 3.45), verified on the bench. */
  bladesNear: 112896,
  /* r0 = 0.75 x distM is the rank curve's full-density knee (grassLayout).
   * 69696 = 264^2 slots over windowM^2 = 756 slots/m^2
   * at the eye (was 434 at 40 k); (2.1/4.5)^2 = 0.22 of that - ~166/m^2 -
   * a soft step from the ring's 128/m^2 (the vKeep fade covers the seam).
   * The old 6.4 knee (r0 4.8 = the window edge) kept full density
   * everywhere: +2.4 ms GPU at walk_path (bench 11-03). */
  tiers: [{ distM: 2.8, blades: 112896 }],
  farM: 4.5,
  fadeM: 2.5, // 11-03: per-blade shrink over 2.0-4.5 m (was a 1.5 m dither ring)
  /* 15-35 cm with per-blade variance (exp 1.5: many
   * short, a few tall). The B2 cut (18-40 cm) READ as 6-15 cm because the
   * height chain shrinks it twice: `carpetHeight` x0.7-1.0 (the carpet was
   * the SHORT population when tussocks existed; with tussockShare 0 it only
   * shrank everything) and `heightCeilM` 0.2 clamped every blade at the
   * ceiling (grass.vert `uHeightCeil`). Now carpetHeight is a near-neutral
   * per-blade jitter and the ceiling matches heightMaxM. */
  heightMinM: 0.15,
  heightMaxM: 0.35,
  heightExp: 1.5,
  widthMinM: 0.008,
  widthMaxM: 0.016,
  // R3 CP3.1: the REAL-only rows carry their live row's gain (see kindGrass.ts).
  ledgeByLayer: { rock: 1, gravel: 1, cliff_rock: 0.6 }, // as in kindGrass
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
  slopeRampDeg: 30, // user 12-30: green slopes keep their grass (was 15..35)
  slopeMaxDeg: 52,
  widthBoostMax: 1.25, // cap the thinning width buy (corn-leaf fix)
  rootShade: 0.85,
  tipShade: 1.0, // tips less pale
  midribGain: 1.04, // 1.06/0.72 read as a creased straw tube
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
  droop: [0.05, 0.12],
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
  tussockShare: 0, // all carpet, like the turf
  clumpCellM: 0.9,
  clumpPull: 0.5,
  clumpJitter: 1,
  clumpEmpty: 0.12,
  clumpSize: [0.6, 1.6],
  clumpHeight: [0.8, 1.5],
  carpetHeight: [0.9, 1.1],
  /* 20 mm x 0.5 x the 1.4
   * thinning boost came out 2.8 cm - a corn leaf at arm's length. Now 10-16 mm
   * with the boost capped at 1.25 -> 16 mm worst case. */
  carpetWidth: [0.01, 0.016],
  carpetBend: [0.3, 0.5],
  tuftRootDark: 0.5,
  carpetRootDark: 0.58,
  clumpLeanRad: 0.16,
  crossShare: 0,
  crossLeanDeg: [0, 0],
  clumpHue: 0.5,
  patchVar: [1.8, 0.35, 0.45, 0.6], // 12-27: same plant groups as the sward
  fieldScaleM: 14,
  /* the USER cam's bare right half is a drift dip in this window -
   * raise the dip globally (same 0.6 floor the grass kind got). */
  fieldDens: [0.6, 1.25],
  carpetDensFloor: 1.2, // tops up sparse grass splat (see grass kind)
  fieldHeight: [0.85, 1.15],
  tallStemShare: 0,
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
  heightCeilM: 0.35, // = heightMaxM; kept as the macro-camera spear guard
  widthTallFromM: 0.35,
  widthTallScale: 0.7
};
