/* sky.ts - analytic sky tunables.
 * Purpose: one source for the atmospheric-scattering numbers (Preetham 1999,
 * "A Practical Analytic Model for Daylight", as implemented by three.js
 * examples/jsm/objects/Sky.js) and for the solar geometry (latitude +
 * declination) that `render/sky/skyModel.ts` and `shaders/lib/sky.glsl` share.
 * The shader reads them through uSkyParams/uSkyTune/uSkyMoon uniforms that
 * render/light.ts rewrites every frame, so a GUI edit re-tints sky, fog and
 * water at once.
 * Units: angles in degrees on this side (converted to radians in skyModel);
 * rayleigh/mie are the dimensionless multipliers of the model's physical
 * extinction coefficients, turbidity is the Ångström turbidity factor.
 * Invariants: turbidity > 0, rayleigh >= 0, mieCoefficient >= 0 and
 * 0 <= mieDirectionalG < 1 (the HG phase diverges at g = 1); skyExposure > 0
 * (it is the only radiance->display scale before ACES).
 * How to change safely: the same numbers must produce a sane sun colour in
 * skyModel.sunTransmittance (the CPU twin) - run `vitest src/render/sky` after
 * a change; the look itself is judged in `npm run shots`
 * (sky_dawn/sky_noon/sky_golden/sky_night). */
export interface SkyTuning {
  /** Observer latitude in degrees (+north). 45 N gives a real night at 22 h. */
  latitudeDeg: number;
  /** Solar declination in degrees: +10 is late-May/July at mid-latitudes. */
  declinationDeg: number;
  /** Ångström turbidity factor: 1 = clean arctic air, 4 = hazy. */
  turbidity: number;
  /** Rayleigh (molecular) scattering multiplier; drives the blue of the sky. */
  rayleigh: number;
  /** Mie (aerosol) scattering coefficient; drives the sunset glow. */
  mieCoefficient: number;
  /** Mie Henyey-Greenstein asymmetry: 0.8 concentrates the forward lobe. */
  mieDirectionalG: number;
  /** Solar radiance before air-mass extinction (Sky.js uses 1000). */
  sunBrightness: number;
  /** Radiance -> display scale applied before tone mapping. Sky.js hard-codes
   * 0.04, which clips the whole noon sky to white through ACES at exposure 1
   * (zenith luminance 0.77); 0.01 keeps a blue zenith (L 0.38, rgb .11/.42/.75),
   * a near-white haze band at the horizon (L 0.95) and a dark dawn zenith. */
  skyExposure: number;
  /** Night sky radiance multiplier: 1 = the moonlit blue palette in the shader
   * (it is already at display scale), 0 = stay on the daytime model. */
  nightAmount: number;
  /** Star field strength (0 disables the hash stars entirely). */
  starAmount: number;
  /** Moon disc radiance multiplier, relative to the night sky level. */
  moonAmount: number;
}

export const SKY_V1: SkyTuning = {
  latitudeDeg: 45,
  declinationDeg: 10,
  turbidity: 2.2,
  rayleigh: 1.6,
  mieCoefficient: 0.005,
  mieDirectionalG: 0.8,
  sunBrightness: 1000,
  skyExposure: 0.01,
  nightAmount: 1,
  starAmount: 1,
  moonAmount: 12
};
