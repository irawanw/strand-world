/* rain.ts - rain tunables: the streak box, the drop physics, the ripple
 * rings rain stamps on the sea, and how fast the ground wets and dries.
 * The *amount* of rain is deliberately NOT here: how hard it rains is weather
 * state, not a knob, so it lives on `params.rainAmount` (a pose or `?rain=` sets
 * it, weather presets will own it) and the GUI edits that.
 * Units: metres, seconds, pixels.
 * How to change safely: `fallMps` is the terminal velocity of a large raindrop
 * (~9 m/s) and both the streak length and the wind slant are derived from it, so
 * changing it alone keeps the geometry consistent; `ringMaxM / ringLifeS` is the
 * ring's expansion speed (~0.6 m/s for a real splash ring) - keep that ratio if
 * you retune either. */

export interface RainTuning {
  /** Streak box half-extents in metres, centred on the camera. The box recycles
   * drops in the vertex shader, so it is the draw distance of the rain: bigger
   * means more drops visible far away, and a bigger wall to fade at the edges. */
  boxXm: number;
  boxYm: number;
  boxZm: number;
  /** Instances. Scaled by the quality preset (a low/shot run takes 35 %). */
  drops: number;
  /** Terminal fall speed of a large raindrop, m/s (~9 for a 2 mm drop). */
  fallMps: number;
  /** Streak length = fallMps x this persistence, in seconds. A 1/60 s exposure
   * gives 0.15 m, which reads as dots, not rain; 0.09 s reads as a streak. */
  streakS: number;
  /** Streak width in SCREEN pixels (not metres): a millimetre-wide drop is a
   * fraction of a pixel at 20 m and would flicker as it aliases. */
  widthPx: number;
  /** Opacity at amount 1. Rain is thin: two overlapping streaks should still
   * show the background. */
  opacity: number;
  /** Ripple rings on the sea: one drop impact per `ringCellM`-square cell, one
   * ring per `ringLifeS` seconds, expanding to `ringMaxM` with a Gaussian
   * annulus `ringWidthM` wide and `ringAmpM` metres of height. */
  ringCellM: number;
  ringLifeS: number;
  ringMaxM: number;
  ringWidthM: number;
  ringAmpM: number;
  /** Ground albedo multiplier where the ground is fully wet and flat. */
  wetDarken: number;
  /** Wet/dry lag in seconds: how long the ground takes to reach the current
   * rain amount, and to dry again once it stops (drying is much slower, which is
   * the whole point of the effect). */
  wetRiseS: number;
  wetDryS: number;
}

export const RAIN_V1: RainTuning = {
  boxXm: 90,
  boxYm: 90,
  boxZm: 90,
  drops: 9000,
  fallMps: 9,
  streakS: 0.09,
  widthPx: 1.4,
  opacity: 0.5,
  ringCellM: 2.5,
  ringLifeS: 0.9,
  ringMaxM: 0.55,
  ringWidthM: 0.08,
  ringAmpM: 0.004,
  wetDarken: 0.42,
  wetRiseS: 4,
  wetDryS: 25
};
