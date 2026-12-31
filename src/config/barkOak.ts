/* barkOak.ts - the OAK1 LAB's baked oak bark: every number the baker reads (L4).
 * Purpose: one typed row drives `render/veg/barkBake.ts`, which bakes albedo/normal/
 *   roughness/AO once in a worker. Shape of the surface comes from refs 4/5/10/11 in
 *   ~/voxel_3js/strand_refs/oak_1115 (mature ENGLISH oak: deep vertical furrows,
 *   blocky plates between them, grey-brown, grey-green lichen crusts on the ridges).
 * LAB ONLY: nothing in the game imports this file. The lab swaps its four DataTextures
 *   over `assets.bark` (lab/tree/main.ts) and overrides the bark uv scale through
 *   `OAK_BAKED_BARK.scale` on its own shape row; the shipped hero keeps ez-tree's oak
 *   JPEGs and ez-tree's own textureScale, so the golden and `?hero=1` cannot move.
 * How to change safely: these are the only knobs - the baker holds no constants. Keep
 *   `furrow[0]`, `fine[0]`, `plates[0..1]`, `lichen[0..1]` and every octave count as
 *   INTEGERS: the noise lattice wraps on them, and a fractional period puts a seam
 *   around the trunk. `barkOak.test.ts` measures the result (furrow anisotropy, lichen
 *   coverage, byte ranges), so a value that stops matching the refs fails here first. */

/** What `bakeBarkMaps` reads. Colours are sRGB 0..1 (the albedo array holds sRGB
 * bytes; three decodes them through the texture's colourSpace). */
export interface OakBarkBake {
  size: number;
  seed: number;
  /** Furrows: [cycles across, cycles down, meander in furrow-widths, weight].
   * cycles-down << cycles-across is what stretches the crack VERTICALLY. */
  furrow: [number, number, number, number];
  furrowOctaves: number;
  /** Plates: [cycles across, cycles down, quantise steps, weight]. */
  plates: [number, number, number, number];
  /** Fine scaly ridges: [cycles across, cycles down, octaves, weight]. */
  fine: [number, number, number, number];
  /** Lichen: [cycles across, cycles down, threshold, how far it replaces the wood]. */
  lichen: [number, number, number, number];
  /** Per-texel colour grain as a full-scale amount (ref5: the bark is never flat). */
  grain: number;
  /** How much of the ridge colour survives at the bottom of a furrow, and how fast
   * the shade rises with height. */
  darkMix: number;
  darkGamma: number;
  dark: [number, number, number];
  mid: [number, number, number];
  lichenTint: [number, number, number];
  roughFurrow: number;
  roughRidge: number;
  roughLichen: number;
  aoBase: number;
  aoGain: number;
  /** Height-to-slope gain of the normal map (the shader multiplies it again by
   * HERO_V1.bark.normalGain, which this row does not touch). */
  normalStrength: number;
  /** The bark uv tile the shader multiplies branch uv by (`uHero.x`). 1.6 is the
   * shipped HERO_V1.bark.tile, so the baked map is judged at the scale the game draws
   * at: 26 furrows then land every 8 cm around a 1.09 m trunk (ref10: 3-8 cm cracks). */
  tile: number;
}

export const OAK_BAKED_BARK: OakBarkBake = {
  size: 1024,
  seed: 4711,
  // 26 cracks across the 1024 px, 7 cycles down: a furrow is 3.7x taller than wide in
  // the map, and the trunk uv (uv is 0..1 per branch, tiled 1.6 both ways) stretches it
  // to ~4.5x on the bark. ref10's cracks are long, not a stipple.
  furrow: [26, 7, 0.9, 0.66],
  furrowOctaves: 3,
  // Plates ~93 px wide, 256 px tall, 4 HARD levels (quantised, not smoothed): slabs.
  plates: [11, 4, 4, 0.2],
  fine: [70, 20, 3, 0.14],
  // Big soft patches, thresholded high so lichen covers about a third of the bark.
  lichen: [5, 3, 0.57, 0.42],
  grain: 0.05,
  // 0.26, not a deep black floor: the measured TRUNK MEAN (ref1 40, ref9 48) is a mean
  // over a lit trunk face, and a floor of 0.16 dragged it to 28.
  darkMix: 0.16,
  darkGamma: 1.5,
  // GREY bark with GREEN LICHEN, not brown wood. Measured, not guessed: a brown ridge
  // (the ez JPEG's pink-tan, or a 0.46/0.395 grey-brown) reads G/R 0.63-0.74 on the lab
  // trunk against ref 0.82-0.88, because the lab's sun is warmer than the light the ref
  // photos were taken in; an all-green map (0.62/0.70) overshot to 0.97. A NEUTRAL grey
  // ridge plus grey-GREEN lichen crusts - which is what ref4/ref5/ref10 actually show -
  // lands the measured G/R at the ref margin without tinting the whole trunk.
  // darkMix/darkGamma are the contrast pair: ref1's trunk is mean 40 with p50 18, i.e.
  // deep dark furrows under bright ridges, not a flat mid-grey.
  dark: [0.13, 0.14, 0.12],
  mid: [0.62, 0.62, 0.51],
  lichenTint: [0.55, 0.62, 0.5],
  roughFurrow: 0.95,
  roughRidge: 0.72,
  roughLichen: 0.1,
  aoBase: 0.3,
  aoGain: 0.66,
  normalStrength: 26,
  tile: 1.6
};
