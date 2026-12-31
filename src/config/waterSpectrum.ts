/* waterSpectrum.ts - the JONSWAP sea-state parameters the GPU ocean sim consumes.
 * Purpose: the waves are a band-limited JONSWAP field simulated on the GPU
 * (`third_party/ultra-water`), so these knobs are spectrum parameters, not
 * per-band amplitudes: nothing here says how big one wave is, only how the sea
 * state is developed (fetch, peak sharpness, directional spread) and how the
 * short end is damped.
 * Inputs: none (pure data). Outputs: `WaterTuning.fft`, copied into
 * `OceanParams` by `render/water/oceanSim.ts` whenever a value moves past the
 * re-spectrum threshold.
 * Angles: the `*DirectionDeg` fields are OUR meteorological headings - the
 * direction the wind/wave travels TOWARD, degrees from north (-Z) clockwise
 * toward east (+X), the same convention as WIND_V1.dirDeg; the sim's
 * wave-vector angle is derived in oceanSim.ts (tested).
 * Invariant: the sea state is a MEAN wind state - a local gust never re-bakes
 * the spectrum (one updateSpectrum() is a 262 k-pixel re-init and a gust
 * crosses in ~42 s); it only re-weights the choppiest cascades via `gustSteep`.
 * How to change safely: everything here is consumed by the sim or by the
 * roughness block in shaders/water/seaWaves.glsl - the two must be read
 * together when a number moves. */

export interface WaterSpectrumTuning {
  /** Fetch of the wind sea, km: how far the wind has blown over unbounded water.
   * A 120 km fetch at 6 m/s is a young, steep, choppy sea - right for a fjord mouth. */
  fetchKm: number;
  /** Peak enhancement factor gamma of the JONSWAP spectrum: 1 = fully developed
   * (Pierson-Moskowitz), 3.3 = the classic lab/sea value, higher = a sharper peak. */
  gamma: number;
  /** 0 = cosine-squared spread (young sea), 1 = the Hasselmann-type cos^(2s) spread
   * with the spectral peak widening with frequency. 0.85 is the source's tuned value. */
  spreadBlend: number;
  /** Extra short-wave energy from the wind sea's own swell term (0..1). */
  windSwell: number;
  /** Gaussian damping of k above ~1/shortWavesFade metres, applied to cascades 0-2:
   * the sim's own anti-aliasing of the short end. */
  shortWavesFade: number;
  /** The same damping for the capillary cascade only. 0.004 is the bare spectrum, but
   * its mean square slope (0.145) is 3x Cox-Munk for the whole sea. The NORMALIZED
   * Beckmann lobe in water.frag means a rougher sea spreads the sun over a longer
   * glitter path instead of brightening it, so the 0.1-0.5 m ripples that make the
   * sun path sparkle do not burn the pixel - which is why this sits at 0.02. */
  capillaryFade: number;
  /** Overall scale on the wind-sea spectrum (0 = flat). */
  waveScale: number;
  /** A second, longer sea state: a distant swell crossing the wind sea. */
  swellScale: number;
  swellWindSpeedMps: number;
  /** Swell heading in OUR convention (see the header). The source's -15 deg is our 75. */
  swellDirectionDeg: number;
  swellFetchKm: number;
  swellSwell: number;
  /** Choppiness: the Lambda in the assemble pass. 0 = sine waves, 1 = crests that
   * lean into the troughs (the horizontal displacement is folded into the slope by
   * the Jacobian, which is also what the foam channel reads). */
  choppiness: number;
  /** How fast the foam/turbulence channel recovers after a crest, per second. The
   * channel is produced for the foam layer; the crest cover itself is the Jacobian. */
  foamRecovery: number;
  /** Wave time as a fraction of real time: the sim's clock advances dt * timeScale,
   * and it wraps at 300 s. */
  timeScale: number;
  /** Re-spectrum policy: rebuild the spectrum only when the MEAN wind has moved
   * more than this much, never per gust. Both are hysteresis thresholds. */
  reSpectrumMinMps: number;
  reSpectrumMinDeg: number;
  /** Sim updates per rendered frame. 1 = every frame (~0.45 ms on a 3060, per the
   * source's own numbers). Raise it only if a CPU renderer (SwiftShader shots) needs
   * the headroom: at 3 the sea animates at 20 Hz, which is still readable. */
  framesPerUpdate: number;
  /** How much the LOCAL gust (windAt) re-weights the two choppiest cascades: 0 keeps
   * the mean-wind sea everywhere, 1 lets a gust double the local ripple slope. */
  gustSteep: number;
  /** Cox-Munk large-scale mean square slope = mssBase + mssPerMps * U (m/s). This is
   * the total slope the sea SHOULD have; the cascades carry part of it and the rest is
   * sub-texel roughness, which widens the glint (see shaders/water/seaWaves.glsl).
   * Measured fit by Cox & Munk 1954 to the scalar wind speed at 10 m. */
  mssBase: number;
  mssPerMps: number;
  /** Mean square slope FLOOR for the specular lobe, in the frag: below it the lobe
   * would go infinitely tight and one texel of the capillary cascade would burn. */
  mssFloor: number;
}
