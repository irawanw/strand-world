/* groundSurface.ts - what covers ground that is not meadow (user 12-30: slopes "too dull
 * and blatant", "if no vegetation then use that rocky slope").
 * Purpose: every number of shaders/ground/groundSurface.wgsl in one place.
 * Inputs: none. Outputs: GROUND_SURFACE_V1. Units: metres, degrees, linear-light colour.
 * Invariants: scan names must be rows of config/materialVariants.ts / materials.ts.
 * How to change safely: change one number, look at the c1/c2/user cams and one close cam. */
export const GROUND_SURFACE_V1 = {
  /** scans: layered blocks with grass in the cracks; dirt with stones */
  slabScan: 'v_rocky_terrain_03',
  debrisScan: 'v_rocks_ground_02',
  /** metres one repeat of a scan covers: blocks up close, benches from afar, stones */
  slabM: 12,
  benchM: 74,
  debrisM: 5,
  /** the close scan hands over to the bench scan between these view depths */
  nearM: [90, 280],
  /** metres of one repeat of the crag field (which part of a face is rock at all) */
  cragM: 330,
  /** close grain on rock and on ledge turf: scan, metres, mean luminance of each scan */
  rockGrain: 'scree',
  turfGrain: 'v_grass_ground',
  grainM: 2.3,
  /** around this slope half of the ground is bare; above solidDeg half of that is rock */
  bareDeg: 35,
  solidDeg: 43,
  /** how much the rock layers dip along the slope (rise per metre) */
  dip: 0.22,
  /** relief strength of blocks, benches, stones in the shading normal */
  bump: [1.2, 1.2, 0.9],
  rockGrey: [0.112, 0.11, 0.106],
  rockTan: [0.142, 0.12, 0.093],
  debris: [0.142, 0.122, 0.098],
  turfA: [0.03, 0.05, 0.014],
  turfB: [0.066, 0.076, 0.024]
} as const;

/** Bare soil between the grass (user 12-30: "not full green ground, add dirt, moss, black
 * sand, small rock, bump, small crater"). One field for the paint, the blades, the far
 * grass and the hollow in the terrain: world/groundSoil.ts (CPU) = render/tsl/
 * groundSoilTsl.ts (GPU), same hash, same numbers. */
export const GROUND_SOIL_V1 = {
  /** octaves: cell metres, weight (sum 1), lattice offset */
  octaves: [
    { cellM: 21, w: 0.38, off: 3.1 },
    { cellM: 7.5, w: 0.36, off: 7.7 },
    { cellM: 2.7, w: 0.26, off: 1.9 }
  ],
  /** the field value where soil begins: on dry ground, on wet ground */
  cutDry: 0.56,
  cutWet: 0.7,
  moist: [0.12, 0.62],
  /** some districts stay lush, others are stony: cell metres, swing of the cut */
  regionM: 280,
  regionSwing: 0.2,
  /** open soil ends between these slopes, degrees: steeper faces are rock and ledges */
  gentleDeg: [24, 32],
  /** width of the grass edge in field units, below / above the cut */
  edge: [0.03, 0.05],
  /** stones lying on open soil: chance per try on full soil (config rock kind) */
  stoneShare: 0.85,
  /** their size against the scree boulders', on flat ground and from this slope (deg) */
  stoneScale: 0.3,
  stoneFullDeg: [8, 26],
  /** stones in the grass of a slope (user's reference: a hillside of mixed boulders): from
   * these slopes, in fields of these cell sizes, noise band, chance per try inside one */
  rubble: { slopeDeg: [18, 28], cellM: [43, 12], band: [0.46, 0.66], share: 0.75 },
  /** the fringe: blades thin and moss or litter shows this much before the clean soil */
  thinEdge: 0.08,
  /** blades left standing on full soil */
  tuftShare: 0.12,
  /** hollow: metres deep, field band where it forms (first two octaves only) */
  dipM: 0.17,
  dipBand: [0.52, 0.74],
  /** small craters: one possible per cell, share of cells, radius range (m), depth and
   * rim height as a share of the radius */
  crater: { cellM: 31, share: 0.42, radiusM: [2.3, 4.2], depth: 0.115, rim: 0.03 }
} as const;

/** The meadow past the blades (shaders/ground/groundMeadow.wgsl): an aerial photo scan of
 * turf at two scales instead of noise. Tile metres, contrast of each, tint of lush and of
 * thin turf (factors on the sward's own colour). */
export const MEADOW_FAR_V1 = {
  scan: 'v_aerial_grass_rock',
  /** share of the scan the blade field hides close up */
  underBlades: 0.25,
  tileM: [11, 63],
  gain: [1.7, 1.5],
  lush: [1.12, 1.15, 0.95],
  dry: [1.5, 1.28, 1.15]
} as const;

/** What the soil is made of (shaders/ground/groundSurfaceLib.wgsl gsSoil). */
export const SOIL_LOOK_V1 = {
  /** gravelly earth, earth with stones, black volcanic sand, moss */
  earthScan: 'v_brown_mud_rocks_01',
  stonyScan: 'v_rocks_ground_02',
  sandScan: 'v_gravel_stones',
  mossScan: 'forest_floor',
  earthM: 2.4,
  stonyM: 4.6,
  sandM: 2,
  mossM: 1.7,
  earthTint: [1.0, 0.99, 0.95],
  stonyTint: [0.86, 0.85, 0.83],
  sandTint: [1.1, 1.05, 1.02],
  mossTint: [0.3, 0.46, 0.17],
  litterTint: [0.4, 0.4, 0.29],
  bump: 1.1,
  /** cracked dry earth: the block scan's gaps, metres of one repeat */
  crackM: 3.4
} as const;
