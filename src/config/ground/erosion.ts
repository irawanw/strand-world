/* erosion.ts - the hillside erosion numbers (world/height/erosion.ts has the method
 * and the request: real gullies in the ground, near and far, user 12-30).
 * Inputs: none (data table). Outputs: EROSION_V1.
 * Units: metres; strength is gully depth as a share of its own wavelength.
 * Values follow the reference's own example (lpmitchell/AdvancedTerrainErosion
 * README: gullyWeight 0.5, detail 1.5, rounding (0.1, 0, 0.1, 2), onset
 * (1.25, 1.25, 2.8, 1.5), assumedSlope (0.7, 1), cellScale 0.7, gain 0.5,
 * lacunarity 2, normalization 0.5); `wavelengthM`, `octaves`, `strength`, the
 * altitude range and `footM` are this world's scale.
 * Invariants: a change moves the ground everywhere on the survey window - bump
 * WORLD_VERSION and re-shoot the hill, far and walk cams.
 * How to change safely: `strength` sets depth, `wavelengthM` the biggest gully
 * spacing; the octave list is truncated per height cut (a far ring keeps only the
 * gullies its vertices can hold), so octaves never pop. */
export interface ErosionTuning {
  on: boolean;
  /** Stripe wavelength of the coarsest octave, metres. */
  wavelengthM: number;
  octaves: number;
  /** Gully height amplitude per unit, as a share of the octave's wavelength. */
  strength: number;
  gullyWeight: number;
  detail: number;
  rounding: readonly [number, number, number, number];
  onset: readonly [number, number, number, number];
  assumedSlope: readonly [number, number];
  cellScale: number;
  gain: number;
  lacunarity: number;
  normalization: number;
  /** Altitude (m above the sea) read as valley (-1) and as peak (+1). */
  valleyM: number;
  peakM: number;
  /** Height above the sea over which erosion fades in (no cut below the beach). */
  footM: readonly [number, number];
  /** 0 = every gully equally deep, 1 = fully random depth per gully. */
  uneven: number;
}

export const EROSION_V1: ErosionTuning = {
  on: true,
  wavelengthM: 170,
  octaves: 3,
  strength: 0.05,
  gullyWeight: 0.5,
  detail: 1.5,
  rounding: [0.1, 0, 0.1, 2],
  onset: [1.25, 1.25, 2.8, 1.5],
  assumedSlope: [0.7, 1],
  cellScale: 0.7,
  gain: 0.45,
  lacunarity: 2,
  normalization: 0.5,
  valleyM: 0,
  peakM: 600,
  footM: [4, 20],
  uneven: 0.9
};

/** The survey's own gullies, cut deeper at load (world/dem/deepenGullies.ts). */
export interface GullyDeepenTuning {
  on: boolean;
  /** Box radius (texels) of the mean the gullies are measured against (run twice). */
  meanTexels: number;
  /** Extra depth below the mean / extra height above it, as a share of the detail. */
  cut: number;
  raise: number;
  /** Most (m) a gully may be cut / a rib raised; reached softly. Uncapped, cliffs moved
   * 54 m and humps of 23 m hid the view behind them. */
  maxCutM: number;
  maxRaiseM: number;
  /** Slope (m/m) and height above the sea (m) over which it fades in. */
  slope: readonly [number, number];
  footM: readonly [number, number];
  /** Neighbourhood (texels) and detail size (m) that read as "a gullied slope". */
  roughTexels: number;
  roughM: readonly [number, number];
}

export const GULLY_DEEPEN_V1: GullyDeepenTuning = {
  on: true,
  meanTexels: 4,
  cut: 1.5,
  raise: 0.6,
  maxCutM: 18,
  maxRaiseM: 4,
  slope: [0.14, 0.3],
  footM: [4, 20],
  roughTexels: 5,
  roughM: [1.5, 5]
};
