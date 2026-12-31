/* config/flowerComposition.ts - the meadow COMPOSITION: where each flower
 * species grows, as three nested scales (docs/G10_FLOWERS.md "The rule").
 *
 *   weight(species, cell) = habitat(cell) x drift(cell) x patch(cell)
 *
 * 1. habitat  - the terrain rule for the species (moisture / sun / curvature /
 *               slope bands over the SplatQuery the ground paints with);
 * 2. drift    - a 20-100 m ribbon ALONG THE CONTOUR: one 3D noise per species
 *               sampled with height as the middle axis, so the iso-band stretches
 *               along a contour by itself (no direction field, so no seams);
 * 3. patch    - the 3-10 m holes and dense spots inside a drift.
 * Outside a drift `stragglerRate` keeps a lone plant, so a drift has a loose
 * edge instead of a border (and no iso-contour, which is the no-pop rule).
 *
 * Inputs: nothing at runtime; read by world/scatter/flowerField.ts (the pure
 * weights) and, through it, by render/veg/forbCells.ts.
 * Outputs: the numbers below.
 *
 * Invariants:
 * - `enabled: false` keeps the OLD fixed-share placement; with it ON the mix
 *   comes from the map. Whether flowers draw AT ALL is still the forb FIELD
 *   switch (FORBS_V1.enabled, `?dan=`), off in the shipped build, so no
 *   default-boot pixel moves while F1-F3 are reviewed;
 * - `planted: false` parks a species: its weight is 0 everywhere, so no cell
 *   ever picks it and no instance is baked or drawn;
 * - every gate downstream is a smoothstep; this file holds the numbers, the
 *   field holds the maths.
 * How to change safely: move a band edge and re-run tools/flower_map.mjs (node
 * only, seconds, no GPU) before any shot; keep the sum of the three species'
 * typical weights under `clumpRateMax`. */

/** One species' habitat band. `band(v, [a,b,c,d])` ramps 0->1 over a..b and
 * 1->0 over c..d; a >= b means "no lower gate", c >= d means "no upper gate". */
import type { DriftPatchRules } from '../world/habitat/composition';
import type { CoLocationRule } from '../world/habitat/record';
export type Band = readonly [number, number, number, number];

export interface SpeciesComposition extends DriftPatchRules {
  /** Draw this species at all? `false` parks it (weight 0, no instance). */
  readonly planted: boolean;
  /** Plants in one clump, [min, max] drawn uniformly. Bigger = denser clumps.
   * Unit: plants. Safe 2-20. Read by world/scatter/forbs.ts. */
  readonly clumpPlants: readonly [number, number];
  /** Gaussian sigma of a plant's offset from the clump centre, metres. Bigger
   * = a looser clump. Unit: metres. Safe 0.15-1.0. Read by forbs.ts. */
  readonly clumpSigmaM: number;
  /** PARKED, and superseded by `colocate` below (docs/G13_HABITAT.md 5): the
   * multiplier a rock neighbour would apply. Unit: multiplier. Safe 1-2. Not
   * read yet - the bridge still carries the composition's rock gain into it so
   * the number is not lost, and the ring the player SEES is the composition's
   * `rockSkirt` plus the species' own rock rule. */
  readonly rockBonus: number;
  /** Grow WITH a thing the ground has: the composition layer's co-location rules
   * (daisy in the ring of a stone, yarrow just off the trail). Unit: metres of
   * reach and the multiplier AT the thing. Absent means the species ignores the
   * indices, which is what the shipped table does; H5 fills it from the
   * composition in config/habitat/flowerBridge.ts, and the only reader is
   * world/scatter/flowerField.ts `habitatAt`, which multiplies the same
   * `colocateGain` the composition's own score uses. */
  readonly colocate?: readonly CoLocationRule[];
  /** Ground wetness gate. Unit: moisture 0..1. */
  readonly moisture: Band;
  /** Sun-facing gate: +1 is the face tilted toward `sunFacingRad`, -1 the
   * cool face. Unit: cosine x sin(slope), -1..1. */
  readonly sun: Band;
  /** Hollow/crest gate: -1 hollow, +1 crest. Unit: normalised curvature. */
  readonly curvature: Band;
  /** Slope gate. Unit: degrees from horizontal. */
  readonly slopeDeg: Band;
}

export interface FlowerComposition {
  /** Master switch: `false` = the old fixed-share clumps, `true` = this map. */
  readonly enabled: boolean;
  /** Scales every species' weight. Bigger = more flowers per unit area.
   * Unit: multiplier. Safe 0-3. URL override ?flDensity=. Read by flowerField. */
  readonly density: number;
  /** Scales every head diameter. Bigger = bigger heads. Unit: multiplier.
   * Safe 0.5-2. URL override ?flHead=. Read by render/veg/forbSystem.ts. */
  readonly headScale: number;
  /** Scales every species' driftLongM. Bigger = longer ribbons. Unit:
   * multiplier. Safe 0.4-3. URL override ?flDrift=. Read by flowerField. */
  readonly driftScale: number;
  /** How much COARSER the drift noise's X and Z axes are than its height axis.
   * At 1 every axis has the species' period, so a band turns over along the
   * contour every `driftLongM` metres and breaks into blobs; bigger lets the
   * height decide where the band is while X/Z bend it slowly. Unit: multiplier
   * on driftLongM. Safe 1-6. Read by flowerField.driftAt. */
  readonly driftLongStretch: number;
  /** Metres above the sea plane (y = 0) a cell must sit at for ANY species to
   * grow there. The wettest, flattest cells in this world are tidal flats BELOW
   * sea level and the moisture + hollow gates love them, so without this the
   * meadow grows under the water. Unit: metres. Safe 0-3. Read by flowerField. */
  readonly minAboveSeaM: number;
  /** The aspect a warm face must point at: at 45 N that is due SOUTH, and the
   * world's north is -Z (config/wind.ts), so south is +Z and the aspect
   * atan2(dh/dz, dh/dx) of a south-tilted face is +pi/2. Unit: radians.
   * Safe -pi..pi. Read by flowerField. */
  readonly sunFacingRad: number;
  /** Cap on the summed weight of all species = the max chance a cell hosts a
   * clump. Bigger = a denser meadow, and it bounds the instance count.
   * Unit: probability. Safe 0.1-0.9. Read by flowerField. */
  readonly clumpRateMax: number;
  /** Domain-warp wavelength that breaks the straight contour runs, metres.
   * Bigger = longer straight ribbons. Unit: metres. Safe 100-600.
   * Read by flowerField. */
  readonly warpWavelengthM: number;
  /** Domain-warp amplitude, metres. Bigger = wavier ribbons. Unit: metres.
   * Safe 5-80. Read by flowerField. */
  readonly warpAmpM: number;
  /** Height window of the patch noise: past it the holes go round on flat
   * ground too. Unit: metres. Safe 2-20. Read by flowerField. */
  readonly patchBandHM: number;
  /** Noise width of the patch edge. Unit: 0..1 noise. Safe 0.02-0.3.
   * Read by flowerField. */
  readonly patchEdge: number;
  /** Species ids are FIXED 0 dandelion, 1 daisy, 2 yarrow, 3 poppy, 4 grassPlume
   * (forb.frag branches on those values), so this record is in that order. */
  readonly species: {
    readonly dandelion: SpeciesComposition;
    readonly daisy: SpeciesComposition;
    readonly yarrow: SpeciesComposition;
    readonly poppy: SpeciesComposition;
    readonly grassPlume: SpeciesComposition;
  };
}

export const FLOWER_COMPOSITION_V1: FlowerComposition = {
  /* the map IS the placement rule; FORBS_V1.enabled (and `?dan=`) still decide
   * whether the forb field draws at all, and that switch is off until F4. */
  enabled: true,
  // GROUND-V2 (user: "reduce new flower and bush population by 30%"): 2 x 0.7 = 1.4.
  density: 1.4, // 2: at 1 the eye-height accept test (6 m from the densest cell) counted only ~12 recognisable heads; 2 doubles the clump density and clears 20
  headScale: 1,
  driftScale: 1,
  driftLongStretch: 3.5,
  minAboveSeaM: 0.6,
  /* 45 N, north = -Z (config/wind.ts): the warm face points +Z = aspect pi/2. */
  sunFacingRad: Math.PI / 2,
  clumpRateMax: 0.55,
  warpWavelengthM: 260,
  warpAmpM: 26,
  patchBandHM: 6,
  patchEdge: 0.1,
  species: {
    /* Moist, flat, hollows - but wide enough to SHARE the main meadow with the
     * daisy. Measured on the 60 m square at (-1860,-4171) (seed 7): the old
     * narrow band gave dandelion cover 11.2 % (mean w 0.087) against daisy 29.7 %
     * (0.266), so only ~11 % of the clumps were dandelions and the eye-height
     * plate showed NO yellow at all, while ref 09 is half yellow. Widening the
     * moisture, curvature and slope bands and opening the drift/patch covers
     * lands it at cover 29.2 % (w 0.254) vs daisy 29.7 % (0.266) - a coin flip
     * per clump, bare meadow 28.3 %. Short-sward gate parked: the sward height is
     * not in SplatQuery yet, so the hollow + flat gates carry the habitat. */
    dandelion: {
      planted: true,
      driftLongM: 25,
      driftBandHM: 1.5,
      driftCover: 0.44,
      driftEdge: 0.12,
      patchM: 5,
      patchCover: 0.48,
      stragglerRate: 0.015,
      clumpPlants: [8, 20],
      clumpSigmaM: 0.4,
      rockBonus: 1.0,
      moisture: [0.35, 0.55, 1, 1],
      sun: [-1, -1, 1, 1],
      curvature: [-1, -0.3, 0.25, 0.6],
      slopeDeg: [0, 0, 14, 24]
    },
    /* mid slope, medium moisture. */
    daisy: {
      planted: true,
      driftLongM: 60,
      driftBandHM: 2.5,
      driftCover: 0.45,
      driftEdge: 0.1,
      patchM: 7,
      patchCover: 0.45,
      stragglerRate: 0.02,
      clumpPlants: [8, 22],
      clumpSigmaM: 0.5,
      rockBonus: 1.5,
      moisture: [0.3, 0.45, 0.68, 0.85],
      sun: [-1, -1, 1, 1],
      curvature: [-0.5, -0.15, 0.35, 0.7],
      slopeDeg: [2, 6, 18, 26]
    },
    /* drier, sun-facing, crest side (docs/G10_FLOWERS.md M2). planted: false
     * would park it: zero weight, so no cell picks it. */
    yarrow: {
      planted: true,
      driftLongM: 35,
      driftBandHM: 2,
      driftCover: 0.5,
      driftEdge: 0.08,
      patchM: 4,
      patchCover: 0.55,
      stragglerRate: 0.005,
      clumpPlants: [3, 7],
      clumpSigmaM: 0.35,
      rockBonus: 1.2,
      moisture: [0.15, 0.3, 0.55, 0.75],
      sun: [-0.5, 0, 1, 1],
      curvature: [-0.4, -0.05, 0.6, 1.0],
      slopeDeg: [2, 6, 22, 30]
    },
    /* POPPY (docs/G13_HABITAT.md 7). Papaver rhoeas is a species of OPEN, DRY,
     * DISTURBED ground - the verge of a field, a gravel patch, a bank - never the
     * damp hollow the dandelion loves. So: moisture band LOW and narrow, full sun
     * (no shade tolerance), convex to flat, and a WIDE slope band because a poppy
     * verge is not choosy about pitch. `driftCover` and `patchCover` are the two
     * numbers that make it a DRIFT rather than a meadow: a poppy comes in sparse
     * splashes of a few plants, not a sward, so the patch is small (4 m) and holds
     * few plants (1-4 per clump). `planted: false` parks it: its weight is 0 in
     * every cell, so `pickFlowerSpecies` can never land in its interval and the
     * whole field stays byte-identical while the plumbing is checked. */
    poppy: {
      planted: false,
      driftLongM: 45,
      driftBandHM: 3,
      driftCover: 0.22,
      driftEdge: 0.14,
      patchM: 4,
      patchCover: 0.2,
      stragglerRate: 0.004,
      clumpPlants: [1, 4],
      clumpSigmaM: 0.55,
      rockBonus: 1.6,
      moisture: [0.05, 0.2, 0.45, 0.62],
      sun: [0, 0.2, 1, 1],
      curvature: [-0.1, 0.15, 0.7, 1.0],
      slopeDeg: [0, 3, 26, 34]
    },
    /* GRASS PLUME (R2 CP2.7): parked in the SHIPPED table like the poppy - a
     * habitat layer (meadowSlopePlume.ts) plants it inside the plot, where its
     * drift numbers live. The head is two crossed textured cards (no near mesh),
     * so the far-card mean is U.uPlumeMean, baked at boot by plumeCardBake. */
    grassPlume: {
      planted: false,
      driftLongM: 14,
      driftBandHM: 2.5,
      driftCover: 0.3,
      driftEdge: 0.14,
      patchM: 5,
      patchCover: 0.25,
      stragglerRate: 0.004,
      clumpPlants: [4, 12],
      clumpSigmaM: 1.2,
      rockBonus: 1, // no rock preference: the plume follows moisture, not disturbed feet
      moisture: [0.2, 0.35, 0.8, 0.9],
      /* NO aspect gate: the poppy round's lesson is that gating a species on
       * slope aspect starves it (docs/G13_HABITAT.md 7). The curvature band is
       * the dandelion's hollow-to-gently-convex meadow band, not the poppy's
       * convex one - a seed head grows in the damp hollow, not on the crest. */
      sun: [-1, -1, 1, 1],
      curvature: [-1, -0.3, 0.25, 0.6],
      slopeDeg: [0, 3, 28, 34]
    }
  }
};
