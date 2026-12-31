/* skyModel.ts - the CPU half of the analytic sky.
 * Purpose: solar geometry (where the sun/moon is at a given time of day) and
 * the atmospheric transmittance of direct sunlight, from the SAME constants as
 * `shaders/lib/sky.glsl` (Preetham et al. 1999; three.js Sky.js ports them).
 * render/light.ts uses these to place the key light and to colour it, so the
 * terrain can never be lit by a sun the sky does not draw.
 * Inputs: timeOfDay (0..1, 0.5 = local solar noon), SkyTuning.
 * Outputs: a unit direction (east = +X, north = -Z, up = +Y - the world axes)
 * and a linear transmittance tint.
 * Model:
 *   hour angle  H = 2*pi*(t - 0.5)                    (0 at solar noon)
 *   sin(el)     = sin(phi)sin(delta) + cos(phi)cos(delta)cos(H)
 *   cos(A)      = (sin(delta) - sin(phi)sin(el)) / (cos(phi)cos(el)),  A from
 *                 north toward east, mirrored to the west half after noon
 *   dir         = (cos(el)sin(A), sin(el), -cos(el)cos(A))
 *   transmittance T_c = exp(-(betaR_c*8400 + betaM_c*1250) * AM(el)) with the
 *   Kasten & Young (1989) air mass AM = 1/(sin el + 0.50572(el_deg+6.07995)^-1.6364)
 * Invariants: solarDirection returns a unit vector for any t; airMass is
 * finite and >= 1 for el >= 0 and clamped (never NaN) below the horizon;
 * sunTint's brightest channel is exactly 1, so brightness is carried by the
 * day factor and only the HUE comes from the physics.
 * How to change safely: betaR/betaM here must track lib/sky.glsl's totalRayleigh
 * and MieConst; `skyModel.test.ts` pins the noon/2-degree colours, and
 * `npm run shots` (dawn/noon/golden/night) judges the result. */
import type { SkyTuning } from '../../config/sky';

/** Anything with x/y/z (THREE.Vector3, a plain object) - keeps this module free
 * of a three.js import so `src/render/sky` stays testable in Node. */
export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

const DEG = Math.PI / 180;

/** Rayleigh scattering coefficients (1/m) for the model's RGB primaries
 * (680/550/450 nm), pre-multiplied exactly as Sky.js does. */
const TOTAL_RAYLEIGH = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5];
/** MieConst = pi * (2pi/lambda)^2 * K, K = (0.686, 0.678, 0.666). */
const MIE_CONST = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14];
/** Optical path lengths at zenith, metres (Sky.js). */
const RAYLEIGH_ZENITH_M = 8400;
const MIE_ZENITH_M = 1250;

/** sin(solar elevation) for timeOfDay 0..1 (0.5 = solar noon). */
export function solarElevationSin(timeOfDay: number, cfg: SkyTuning): number {
  const phi = cfg.latitudeDeg * DEG;
  const delta = cfg.declinationDeg * DEG;
  const h = (timeOfDay - 0.5) * Math.PI * 2;
  return Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(h);
}

/** Unit vector TOWARD the sun. East = +X, north = -Z, up = +Y. */
export function solarDirection(timeOfDay: number, cfg: SkyTuning, out: Vec3Like): Vec3Like {
  const phi = cfg.latitudeDeg * DEG;
  const delta = cfg.declinationDeg * DEG;
  const h = (timeOfDay - 0.5) * Math.PI * 2;
  const sinEl = Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(h);
  const cosEl = Math.sqrt(Math.max(0, 1 - sinEl * sinEl));
  // azimuth from north, toward east; the acos branch is the morning half
  const cosA = cosEl > 1e-6 ? (Math.sin(delta) - Math.sin(phi) * sinEl) / (Math.cos(phi) * cosEl) : -1;
  let a = Math.acos(Math.min(1, Math.max(-1, cosA)));
  if (Math.sin(h) > 0) a = Math.PI * 2 - a; // afternoon: west half
  out.x = cosEl * Math.sin(a);
  out.y = sinEl;
  out.z = -cosEl * Math.cos(a);
  return out;
}

/** 0 while the sun is above +0.06 sin-elevation (about 3.4 deg), 1 once it is
 * 3.4 deg below the horizon. CPU twin of `skyNightFactor` in
 * shaders/lib/sky.glsl: stars, the moon disc, the moon key light and the blue
 * night ambient all fade in on this one curve, so dusk is continuous. */
export function nightFactor(sinElevation: number): number {
  const t = Math.min(1, Math.max(0, (0.06 - sinElevation) / 0.12));
  return t * t * (3 - 2 * t);
}

/** CP10 sky-fill curve: zenith luma of the Preetham model relative to solar noon,
 * fitted to samples of `skyRadianceTsl` at dir=(0,1,0) (8.4 h, sinEl 0.532 ->
 * 0.423; 9.6 h 0.686 -> 0.643; 10.8 h 0.785 -> 0.881; noon -> 1.0), i.e.
 * (clamped sinEl / noon sinEl)^2. Used by render/light.ts to make the sky ambient
 * darker and bluer at low sun while keeping the calibrated 8.4 h fill in range. */
export function skyZenithRatio(sinElevation: number, sky: SkyTuning): number {
  const phi = sky.latitudeDeg * DEG, delta = sky.declinationDeg * DEG;
  const noonSin = Math.max(1e-3, Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta));
  const r = Math.min(1, Math.max(0, sinElevation) / noonSin);
  return r * r;
}

/** Relative optical path length (Kasten & Young 1989). 1 at the zenith, ~38 at
 * the horizon; below the horizon the input is clamped so the sunset colour
 * stays finite (the day ramp, not the air mass, is what darkens the night). */
export function airMass(sinElevation: number): number {
  const s = Math.max(sinElevation, 0.017); // ~1 deg: keeps AM <= 58
  const deg = Math.asin(Math.min(1, s)) / DEG;
  return 1 / (s + 0.50572 * Math.pow(deg + 6.07995, -1.6364));
}

/** Per-channel extinction coefficients (1/m) shared with lib/sky.glsl. */
export function extinction(cfg: SkyTuning): { rayleigh: number[]; mie: number[] } {
  const c = 0.2 * cfg.turbidity * 1e-17;
  return {
    rayleigh: TOTAL_RAYLEIGH.map((v) => v * cfg.rayleigh),
    mie: MIE_CONST.map((m) => 0.434 * c * m)
  };
}

/** Direct-sun transmittance (linear, un-normalised): how much of the sun's
 * white survives the atmosphere at this elevation. Reddened at sunrise. */
export function sunTransmittance(sinElevation: number, cfg: SkyTuning, out: Vec3Like): Vec3Like {
  const { rayleigh, mie } = extinction(cfg);
  const am = airMass(sinElevation);
  out.x = Math.exp(-(rayleigh[0]! * RAYLEIGH_ZENITH_M + mie[0]! * MIE_ZENITH_M) * am);
  out.y = Math.exp(-(rayleigh[1]! * RAYLEIGH_ZENITH_M + mie[1]! * MIE_ZENITH_M) * am);
  out.z = Math.exp(-(rayleigh[2]! * RAYLEIGH_ZENITH_M + mie[2]! * MIE_ZENITH_M) * am);
  return out;
}

/** The sun's HUE only: transmittance scaled so its brightest channel is 1,
 * then pulled back toward white by `strength` (1 = pure physics, which is a
 * deep orange even at noon because Mie dominates). Brightness rides on the day
 * factor in render/light.ts, so a low sun dims instead of going black. */
export function sunTint(sinElevation: number, cfg: SkyTuning, strength: number, out: Vec3Like): Vec3Like {
  sunTransmittance(sinElevation, cfg, out);
  const max = Math.max(out.x, out.y, out.z) || 1;
  const w = 1 - strength;
  out.x = w + strength * (out.x / max);
  out.y = w + strength * (out.y / max);
  out.z = w + strength * (out.z / max);
  return out;
}
