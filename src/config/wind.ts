/* wind.ts - tunables for the one global wind state.
 * Purpose: every weather consumer (sea ripples now, clouds, rain/snow 6,
 * gameplay forces P11) reads wind through `world/wind.ts`, and that module reads
 * these numbers. One place, so a gust that bends the water is the same gust that
 * will advect the clouds.
 * Units: degrees, metres/second, 1/metre. `dirDeg` is the METEOROLOGICAL heading
 * the wind blows TOWARD, measured from north (-Z) clockwise toward east (+X) -
 * the same axes the world uses, so a heading of 90 deg is +X.
 * Invariants: `speedMps` is the MEAN speed; the gust field only modulates it, so
 * the time/space average of `windAt()` equals `speedMps` (wind.test.ts pins it).
 * `gustAmp` is a fraction of the mean, so 1.0 cannot produce a negative speed.
 * How to change safely: the gust field's spatial frequency is duplicated in
 * shaders/lib/wind.glsl (GLSL cannot import TS) - change `noiseScalePerM` in
 * both or the water's ripples and the CPU sampler drift apart in scale. The gust
 * field drifts downwind at `speedMps` (advection), which is why there is no
 * separate time-rate constant: a gust cell passes a fixed point in
 * (1/noiseScalePerM)/speedMps seconds, ~42 s at the defaults. */
export interface WindTuning {
  /** Heading the wind blows toward, degrees from north (-Z) toward east (+X). */
  dirDeg: number;
  /** Mean wind speed at 10 m, m/s. */
  speedMps: number;
  /** Gust amplitude as a fraction of the mean, 0..1: the local speed ranges
   * over speedMps * [1-gustAmp, 1+gustAmp]. */
  gustAmp: number;
  /** Spatial frequency of the gust field, cycles per metre. 0.004 puts one gust
   * cell at ~250 m, which is the scale that reads as bands on the sea from
   * 100 m up and still varies over a walking player. */
  noiseScalePerM: number;
}

export const WIND_V1: WindTuning = {
  dirDeg: 245,
  speedMps: 6,
  gustAmp: 0.5,
  noiseScalePerM: 0.004
};

/** OAK4 Step C: hierarchical wind pose tuning (catalog data - per KIND these rows differ;
 *  the oak's row is here). The pose pass walks the axis hierarchy once per frame; these are
 *  the per-level bend amplitude (rad at 10 m/s) and frequency (Hz). Thick parts are slow and
 *  stiff, thin parts fast and loose (cantilever frequency ~ r / L^2). STARTING values from
 *  the plan; tune in lab v2 against a 4 s strip. `copies` = phase variants so neighbours do
 *  not sway in lockstep. */
export interface WindPoseTuning {
  /** phase copies rendered as rows of the pose target (neighbouring trees pick different rows). */
  copies: number;
  /** bend amplitude in radians at 10 m/s, per level 0..3 (trunk, limb, branch, twig+). */
  gain: readonly [number, number, number, number];
  /** sway frequency in Hz, per level 0..3. */
  freq: readonly [number, number, number, number];
  /** blade flutter frequency in Hz (leaf-only, analytic, no texture fetch). */
  leafFlutterHz: number;
}

export const WIND_POSE_V1: WindPoseTuning = {
  copies: 4,
  gain: [0.004, 0.02, 0.06, 0.12],
  freq: [0.25, 0.55, 1.1, 2.2],
  leafFlutterHz: 6.5
};
