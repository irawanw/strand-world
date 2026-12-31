/* kindMoss.ts - the moss cushion kind (domes, not blades).
 * One GrassKindTuning block of GRASS_V1 (config/grass.ts); every field is
 * documented on the GrassKindTuning interface in config/grass/grassTypes.ts. */
import type { GrassKindTuning } from './grassTypes';

export const MOSS_KIND: GrassKindTuning = {
  /* 1024 tufts / 64 m^2 = 16 per m^2 of a 0.15-0.4 m cushion: overlapping
   * enough to read as a mat in a hollow. The lattice must be a power-of-two
   * square (32x32) so the tier subsets stay a bijection of the cell map. */
  bladesNear: 1024,
  tiers: [
    { distM: 16, blades: 1024 },
    { distM: 32, blades: 256 },
    // the 16-slot far tier went with the grass one (same reason, same ring).
    { distM: 60, blades: 64 }
  ],
  // the same ring as grass (config/detailRings.ts), so the tufts do not leave
  // a mossy ring inside the field that fades out around them
  farM: 100, // = detailRings ringsFor(R).grassFarM (capped by GRASS_BLADE_MAX_M)
  // 0.04-0.09 m: the old 0.06-0.12 domes read as stones at the
  // walk pose; a lower cap hides most of the silhouette in the ground's grain.
  heightMinM: 0.04,
  heightMaxM: 0.09,
  heightExp: 1,
  widthMinM: 0.15,
  widthMaxM: 0.4,
  /* M1: the 3D dome is OFF - "moss tufts are disturbing,
   * no realism". Moss is now a GROUND material (SPLAT_V1.render.mossGround,
   * lib/ground.glsl): mask, colour, roughness and a lumpy normal, no geometry.
   * Zero densities mean no patch is ever generated, so the MOSS program draws
   * nothing; the kind's tuning stays for M3 (the optional fuzz population). */
  densityByLayer: { forest_floor: 0, rock: 0, cliff_rock: 0, gravel: 0 },
  /* Tufts are already a sprinkling, so a patch is never thinned for being sparse:
   * floor 1 keeps the quality a no-op, and the shader keeps one code path for both
   * kinds. */
  qualityAtDensity: 0.25,
  qualityFloor: 1,
  sparseHeightGain: 0,
  slopeRampDeg: 45,
  slopeMaxDeg: 55,
  widthBoostMax: 3,
  fadeM: 25, // the same last-quarter dissolve as grass (see grass.fadeM)
  rootShade: 0.7,
  tipShade: 1.1,
  midribGain: 1.0, // a moss dome has no width to fold - neutral
  bladeEdgeShade: 1.0,
  rootAo: 0.55,
  dryMix: 0.04,
  dryYellowTint: 0.0, // the moss cushion keeps its own dry/wet pair
  dryFieldMax: 0.4,
  colourGain: 1.1,
  // A darker, wetter pair than the sward: a moss cushion is in shade by default.
  /* -B: Racomitrium
   * is GREY-green, not saturated olive (the old pair 0.045/0.075/0.02).
   * Linear near the agreed (0.16,0.20,0.12), a touch darker so the dome's
   * own shading still has room. */
  lushColour: [0.13, 0.17, 0.115],
  tipColour: [0.13, 0.17, 0.115], // moss stays one colour
  // a dry cushion is DARKER than its ground, not lighter - but
  // GREYER too (the pale grey lichen crust of a dry Racomitrium mat).
  strawColour: [0.16, 0.18, 0.15],
  groundPull: 0.25,
  translucency: 0.08,
  specular: 0,
  droop: [0, 0],
  faceYawBlend: 0,
  tipTaperFrom: 1.25,
  hueCurvGain: 0,
  // 0.6 flattened the dome into a paper cut-out - the
  // review's worst object in the frame. 0.25 keeps the dome's own radial
  // shading, so it catches a light side and a shadow side.
  groundNormalMix: 0.25,
  // The ground's own lichen-rock scan, one tile per 15 cm (: 60 cm
  // made the grain bigger than the cushion): the tuft borrows its GRAIN only
  // (texel / slice mean), never its hue.
  grainAsset: 'lichen_rock',
  grainTileM: 0.15,
  windSin: 0,
  windGust: 0,
  phaseJitter: 0.1,
  swayRateRadPerS: 0,
  curl: 0.05,
  minPxWidth: 1.2,
  /* A cushion is a dome, not a plant: no clump swing (the ground's own macro field
   * already varies it), no stems, no leaves, no seed head - those knobs exist for
   * blades and the MOSS program never reads them. The tip fade covers the crown
   * only (review: the macro shot was a wall of flat pale domes with hard
   * silhouette edges). */
  clumpRange: [1, 1],
  /* neutral: share 1 puts every blade on the tussock path, where pull 0,
   * empty 0 and size/height 1 reproduce the old even field exactly; the root
   * darkener is off (the dome shades itself). */
  tussockShare: 1,
  clumpCellM: 1,
  clumpPull: 0,
  clumpJitter: 0,
  clumpEmpty: 0,
  clumpSize: [1, 1],
  clumpHeight: [1, 1],
  carpetHeight: [1, 1],
  carpetWidth: [0.05, 0.05],
  carpetBend: [0, 0],
  tuftRootDark: 1,
  carpetRootDark: 1, // moss domes: no per-blade root AO
  clumpLeanRad: 0,
  crossShare: 0,
  crossLeanDeg: [0, 0],
  clumpHue: 0,
  fieldScaleM: 14,
  fieldDens: [1, 1],
  carpetDensFloor: 1, // moss: no carpet population, neutral
  fieldHeight: [1, 1],
  tallStemShare: 0,
  tallStemGain: 1,
  seedStemShare: 0,
  seedStemHeight: 1,
  seedStemWidth: 1,
  seedTipFrom: 1,
  leafRootFrac: [0, 0],
  leafLeanDeg: [0, 0],
  leafLength: [1, 1],
  leafWidth: 1,
  leafDroop: 0,
  tipFade: [0.9, 1.05],
  // a cushion's own range already ends at 0.09 m, and it is a dome, not a blade:
  // no height ceiling to speak of and no tall-blade narrowing.
  heightCeilM: 0.1,
  widthTallFromM: 100,
  widthTallScale: 1
};
