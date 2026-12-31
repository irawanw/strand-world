/* haze.ts - aerial perspective applied once per pixel in the cloud apply pass (realism R-H1).
 * Purpose: the user's references r1/r3 show distance haze on EVERYTHING beyond ~100 m
 *   (trees, grass, ridges), tinted like the sky behind it. Our per-material fog only reached
 *   the terrain, so trees and grass stayed fully saturated at 500 m ("smooth teletubby land").
 *   The apply pass already knows every geometry sample's depth, so the haze lives there.
 * Model: Beer-Lambert with an exponential height profile,
 *   sigma(y) = sigma0 * exp(-(y - baseY) / heightM),
 *   tau = integral of sigma along the eye->point segment (closed form in webgpuApply.wgsl),
 *   colour = sky radiance along the ray (webgpuSky.wgsl skyRadiance, the dome's own sky).
 *   sigma0 is raised at low sun: sigma0 * (1 + lowSunGain * lowSun), with lowSun =
 *   1 - smoothstep(lowSunFrom, lowSunTo, sunY), so morning and sunset read hazier (r3).
 * Units: sigma0 1/m, heights m, sunY = sine of the sun elevation.
 * How to change safely: values only; the shader reads them through cloudScreenApply.ts. */
export interface HazeTuning {
  enabled: boolean;
  /** Extinction at baseY, 1/m. It stacks on the terrain's own exp2 fog (LIGHT_V1.fogDensity),
   *  so it is half the single-haze value: 1.2e-4 / 1200 m read as one flat milky veil over a
   *  3-4 km ridge (user 12-28 "very bad haze"); 0.6e-4 / 400 m keeps the ridge's texture and
   *  makes its foot hazier than its crest. */
  sigma0: number;
  baseY: number;
  heightM: number;
  lowSunGain: number;
  lowSunFrom: number;
  lowSunTo: number;
}

export const HAZE_V1: HazeTuning = {
  enabled: true,
  sigma0: 0.42e-4,
  baseY: 0,
  heightM: 400,
  lowSunGain: 1.5,
  lowSunFrom: 0.05,
  lowSunTo: 0.35
};

/** sigma0 for this sun height (pure; the uniform writer calls it once per frame). */
export function hazeSigma(sunY: number, cfg: HazeTuning = HAZE_V1): number {
  if (!cfg.enabled) return 0;
  const t = Math.min(1, Math.max(0, (sunY - cfg.lowSunFrom) / (cfg.lowSunTo - cfg.lowSunFrom)));
  const low = 1 - t * t * (3 - 2 * t);
  return cfg.sigma0 * (1 + cfg.lowSunGain * low);
}
