/* clouds.ts - tunables for the two cloud layers.
 * Purpose: a high sheet at `baseYm` and a low bank at `lowBaseYm`, both drawn by
 * shaders/lib/clouds.glsl inside the sky function (so the dome, the sea's mirror
 * and the terrain fog all show the same clouds), and sampled once more in
 * terrain.frag for the sheet's shadows. The low bank exists so a walk up
 * a hill can end INSIDE cloud: at 600-900 m it sits at the height the
 * seed-7 peak reaches, and the player walks into it rather than under it.
 * (weather presets) drives the cover/density values; the GUI edits them now.
 * Inputs: read by render/clouds/cloudSystem.ts (which publishes them into the
 * shared uniform object `U`) and by the debug panel.
 * Outputs: `CLOUD_V1`.
 * Invariants: each layer is a plane, not a volume - `thicknessM` is only the
 * depth the two lighting taps travel along the sun, never a second dimension.
 * `scaleM` is metres per texture tile, so `cover` is scale-free: a 3 km tile on
 * a 256² field is ~12 m/texel at the layer, which is why the field must be baked
 * (an ALU fbm at that ratio aliases on a 3060 - the guide's speed rule).
 * How to change safely: `baseYm` and `scaleM` trade off against each other -
 * raising the layer with the tile size fixed makes clouds smaller in angle.
 * Changing the bake parameters (octaves, channel bands) changes every screenshot
 * and the pinned values in world/cloudNoise.test.ts. */
export interface CloudTuning {
  /** Texel edge of the baked RGBA cloud field (power of two: mipmaps). */
  textureSize: number;
  /** World metres one texture tile spans at the layer. The coarse band's feature
   * size is scaleM/4, so 6000 m gives ~1.5 km sheets - the scale Death Stranding
   * shoots at. Under ~4 km the field reads as scattered puffs, not weather. */
  scaleM: number;
  /** World Y of the layer plane, metres. */
  baseYm: number;
  /** Depth of the layer, metres: how far the lighting taps walk along the sun. */
  thicknessM: number;
  /** 0..1 sky coverage: the field is thresholded at `1 - cover`. */
  cover: number;
  /** 0..1 opacity of a fully covered texel. */
  density: number;
  /** Width of the coverage ramp in field units: soft (0.35) to hard (0.05). */
  edgeSoftness: number;
  /** How strongly a cloud darkens the ground key under it (1 = the density ceiling;
   *  >1 over-drives the high sheet so a cloud interior takes ~40 % of the key). */
  shadowStrength: number;
  /** Henyey-Greenstein asymmetry: +0.7 scatters forward, i.e. a silver lining. */
  hgG: number;
  /** Scale from the key light (sun by day, moon at night) to cloud radiance. */
  sunScale: number;
  /** Scale from the hemisphere sky colour to a cloud's unlit side. */
  ambientScale: number;
  /** Distance in metres at which the sheet has dissolved into the sky colour
   * (the fog idea, tuned for one thin layer rather than the whole air). The low
   * bank uses a fraction of this: it is nearer, so it stays visible longer. */
  hazeM: number;
  /** Low bank base Y in metres. It must sit ABOVE the highest ground in
   * the world: the Isafjordur DEM crests at 860 m, and a bank based at 570 m put
   * the establishing camera inside it, where `bankFogDensityM` leaves ~100 m of
   * view and the whole frame goes white. So the bank is now the
   * layer you look UP at, not one a walk enters. */
  lowBaseYm: number;
  /** Low bank depth in metres. Thin, because the "inside the cloud" view is a
   * coverage blend, not a volume march: 300 m reads as a bank you pass through. */
  lowThicknessM: number;
  /** Low bank coverage 0..1. Low on purpose: inside a 30%-covered bank you drift
   * in and out of white instead of losing the whole view at once. */
  lowCover: number;
  /** Low bank opacity 0..1. */
  lowDensity: number;
  /** Extra fog density in 1/m while the eye is inside the bank, at cover 1
   * . ADDED to the altitude-attenuated mist density, not multiplied into it:
   * a cloud is its own extinction, and at the 575 m bench the height term alone
   * would leave ten kilometres of visibility inside a cloud. The exp2 curve halves
   * at 1.18/density, so 0.012 1/m is ~100 m of view at full cover - the cloud_walk
   * hillside fades out while the first 20 m stay readable. 0 turns it off. */
  bankFogDensityM: number;
  /** Macro "weather" fetch: the same field read again at this fraction of the
   * tile, rotated 0.6 rad, so its lattice never lines up with the tile's. A
   * 6 km tile seen out to the horizon repeats ten times across the sky; the
   * macro read bends and re-covers every copy differently, so the sky stops
   * looking copy-pasted. 0.173 -> the macro pattern repeats every ~35 km. */
  macroScale: number;
  /** Domain-warp amplitude in TILE units (0.3 = 1.8 km at scaleM 6000): how far
   * the macro read pushes the lookup, which bends each repeat of a blob into a
   * different shape. 0 turns the warp off. */
  macroWarp: number;
  /** How much the macro read moves `cover` up/down (+-half of this): clear
   * patches and heavier banks across the sky instead of one even cover. Faded
   * to 0 at cover 0 and 1, so a clear sky stays clear and overcast stays shut. */
  macroCover: number;
}

export const CLOUD_V1: CloudTuning = {
  textureSize: 256,
  scaleM: 6000,
  baseYm: 2000,
  thicknessM: 600,
  cover: 0.68,
  density: 1.0,
  edgeSoftness: 0.15,
  shadowStrength: 0.72,
  hgG: 0.7,
  sunScale: 0.55,
  ambientScale: 1,
  // a ray at 2 deg elevation crosses the sheet 57 km away, so the haze has to
  // reach well past that or every pose shows a cloudless horizon band
  hazeM: 120000,
  // Above the highest ground in the shipped window (the Isafjordur DEM crests at
  // 860 m) by a 440 m margin, so no camera standing on the terrain is inside the
  // bank: based at 570 m it swallowed the establishing view, whose eye was at
  // 715 m, and the bank fog (0.012 1/m at cover 1, ~100 m of view) drew a white
  // frame. The layer now reads as overhead cloud over the plateaus.
  lowBaseYm: 1300,
  lowThicknessM: 160,
  lowCover: 0.55,
  lowDensity: 0.85,
  bankFogDensityM: 0.012,
  macroScale: 0.173,
  macroWarp: 0.3,
  macroCover: 0.5
};
