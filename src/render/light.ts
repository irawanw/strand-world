/* light.ts - the sun/sky light rig (P1.7 placeholder; analytic).
 * Purpose: turn one number - params.timeOfDay - into everything the renderer
 * needs, so the sky dome, the terrain/water fog and the three.js lights can
 * never disagree: the astronomical sun direction, the key light (the sun by day,
 * the moon when it is down), the hemisphere ambient, the sky-model uniforms and
 * the tone-mapping exposure.
 * Inputs: params.timeOfDay (0..1, 0.5 = local solar noon) + the rig's tuning
 * object (`lightFor()`: LIGHT_V1 live, LIGHT_V1 + REAL_V1.light in real mode) +
 * SKY_V1.
 * Outputs: the shared uniform object `U` (render/shared/uniforms.ts), which
 * every ShaderMaterial spreads - one write per frame re-lights the whole scene,
 * with no per-material or per-node copying at all.
 * Model: sun position from the solar geometry in render/sky/skyModel.ts;
 * `day = clamp(sinEl*dayRamp + dayBias, nightFloor, 1)` is the brightness ramp,
 * `night = smoothstep(+0.06, -0.06, sinEl)` is the sun->moon crossfade (the
 * same function the sky shader uses for stars and the moon disc). The key
 * colour is the atmospheric transmittance hue (skyModel.sunTint) times `day`;
 * at night it becomes a cool moon tint along a direction opposite the sun.
 * Exposure is lerped by `day` because a night shot that is lit correctly is
 * still unreadable without more tone-mapping exposure.
 * Invariants: no allocation per frame (every write goes into an existing
 * .value); uKeyDir stays unit length; fog colour is NOT computed here - it is
 * skyRadiance(viewDir) evaluated per pixel in the shaders, so distant
 * terrain melts into the exact part of the sky behind it.
 * How to change safely: keep the rig a pure function of (timeOfDay, cfg, skyCfg,
 * elapsed) so it stays testable in Node against an isolated
 * createSharedUniforms() (light.test.ts); P3 replaces the ambient term with an
 * IBL probe but keeps this interface. */
import { setFogHour } from './clouds/screen/valleyFog';
import * as THREE from 'three';
import type { System } from '../app/systems';
import type { Params } from '../app/params';
import { FOG_V1, LIGHT_COLORS, LIGHT_V1, type LightTuning } from '../config/lighting';
import { killDefines } from '../debug/kills';
import { REAL_V1, realOn } from '../config/realism';
import { realGroupArmed } from './shared/realDefines';
import { SKY_V1, type SkyTuning } from '../config/sky';
import { CLOUD_V1 } from '../config/clouds';
import { nightFactor, skyZenithRatio, solarDirection, solarElevationSin, sunTint } from './sky/skyModel';
import { U } from './shared/uniforms';
import type { SharedUniforms } from './shared/uniformTypes';

/** Day light factor in [nightFloor, 1] from sin(solar elevation). */
export function dayFactor(sinElevation: number, cfg: LightTuning): number {
  return Math.min(1, Math.max(cfg.nightFloor, sinElevation * cfg.dayRamp + cfg.dayBias));
}

/** RL2.11d: the `?tk=FOGCLOUD` arm (the pre-RL2.11d fog colour, the FULL cloud
 * sheet instead of its low-pass mean). Resolved once at module load - the URL is
 * fixed for a page's life - and written into `uFogCloudMean` by the rig below, so
 * EVERY material that includes lib/clouds.glsl flips together (a define would
 * only reach the one material that carries the kill bag). `FOG_V1.cloudInFog`
 * stays the live knob the GUI edits. */
const FOGCLOUD_FULL_ARM = 'KILL_FOGCLOUD' in killDefines('tk', ['FOGCLOUD']);

/** CP1.12 - which tuning this page's rig runs on: `LIGHT_V1` for the live game,
 * `LIGHT_V1` with the realism overlay spread over it in real mode.
 * Called ONCE at boot (app/systems.ts), not per frame: the overlay is a look
 * decision, and `LIGHT_V1` itself stays untouched because the live rig reads that
 * object every frame and the debug panel edits it live - spreading is what keeps
 * the live frame byte-identical (the golden gate proves it).
 * `?rk=LIGHT` returns the live rig, which is how the overlay is A/B-ed on one
 * frozen step. NOTE for the debug panel: in real mode the three overlaid numbers
 * (sun, hemi, sun tint) are frozen at the boot copy, so those three sliders stop
 * responding there - every other LIGHT_V1 slider still does.
 * Inputs: `REAL_V1.light` (three numbers) and `LIGHT_V1` (the rest). Both are
 * config objects; nothing here reads the URL, the frame or the scene. */
export function lightFor(): LightTuning {
  if (!realOn() || !realGroupArmed('LIGHT')) return LIGHT_V1;
  const o = REAL_V1.light;
  // the prototype keeps what a place changes on the way (fog base and density, render/terrain/placeLook.ts)
  return Object.assign(Object.create(LIGHT_V1) as LightTuning,
    { sunIntensity: o.sunIntensity, hemiIntensity: o.hemiIntensity, sunTintStrength: o.sunTintStrength });
}

/** A colour set with the hexes widened to `number`, so an overlay may replace one of
 * them (`LIGHT_COLORS` itself is an `as const` object of literal hexes). */
export type LightColors = { readonly [K in keyof typeof LIGHT_COLORS]: number };

/** CP1.12b: which sky colour fills a shadow on this page. LIVE reads `LIGHT_COLORS`; real
 * mode replaces `ambientDay` with the sweep's winner (and `?ambK=` overrides that again for
 * the sweep itself). Resolved ONCE at boot into a cached object, exactly like `lightFor()`
 * resolves the three numbers, so `updateLightState` stays allocation-free and the live
 * object identity is untouched. `?rk=LIGHT` puts the live colours back - the same A/B the
 * numbers use. */
export function lightColorsFor(): LightColors {
  if (!realOn() || !realGroupArmed('LIGHT')) return LIGHT_COLORS;
  const ambientDay = REAL_V1.light.ambientDay;
  if (ambientDay === LIGHT_COLORS.ambientDay) return LIGHT_COLORS;
  return { ...LIGHT_COLORS, ambientDay };
}

const tmpTint = { x: 0, y: 0, z: 0 };
const tmpAmbDay = new THREE.Color();
const tmpAmbNight = new THREE.Color();
const tmpGroundDay = new THREE.Color();
const tmpGroundNight = new THREE.Color();
const tmpMoon = new THREE.Color();
const tmpBounce = new THREE.Color();

/** Share of the sun-to-moon crossfade, either side of its middle, over which the key light fades out and in. */
const HAND_OVER = 0.9;

/** Evaluate the whole rig for one time of day into `out` (no allocation). */
export function updateLightState(
  timeOfDay: number,
  cfg: LightTuning,
  sky: SkyTuning,
  elapsedS: number,
  out: SharedUniforms = U,
  colors: LightColors = LIGHT_COLORS
): SharedUniforms {
  const sinEl = solarElevationSin(timeOfDay, sky);
  solarDirection(timeOfDay, sky, out.uSunDir.value);
  const day = dayFactor(sinEl, cfg);
  const night = nightFactor(sinEl);
  out.uTime.value = elapsedS;
  out.uDay.value = day;
  out.uNight.value = night;

  // key: sun tint * day, crossed into moonlight as the sun goes down
  sunTint(sinEl, sky, cfg.sunTintStrength, tmpTint);
  const sunK = cfg.sunIntensity * day;
  tmpMoon.setHex(LIGHT_COLORS.moon).multiplyScalar(cfg.moonIntensity);
  const inv = 1 - night;
  // where the key changes from sun to moon it points the other way at once: no direct light just then
  const handOver = Math.min(1, Math.abs(1 - 2 * night) / HAND_OVER), keyK = handOver * handOver * (3 - 2 * handOver);
  out.uKeyColor.value.setRGB(
    ((tmpTint.x * sunK) * inv + tmpMoon.r * night) * keyK,
    ((tmpTint.y * sunK) * inv + tmpMoon.g * night) * keyK,
    ((tmpTint.z * sunK) * inv + tmpMoon.b * night) * keyK
  );
  // the moon is exactly opposite the sun: (1 - 2*night) walks the key from the
  // sun (night 0) through the horizon to -sunDir (night 1). Blending through the
  // horizon is harmless because the Lambert term clamps at 0.
  out.uKeyDir.value.copy(out.uSunDir.value).multiplyScalar(1 - 2 * night).normalize();
  tmpAmbDay.setHex(colors.ambientDay);
  tmpAmbNight.setHex(colors.ambientNight);
  tmpGroundDay.setHex(colors.groundDay);
  tmpGroundNight.setHex(colors.groundNight);
  // CP10 step 2: low-sun sky fill is darker and bluer than noon. `skyZenithRatio`
  // is the fitted zenith-luma curve from skyModel normalized to [1.0, 1.08]; at
  // 8.4 h ratio 0.42 -> k 1.034, noon k 1.08 (low sun remains darker). The chroma tilt is small and only at low sun.
  const skyRatio = skyZenithRatio(sinEl, sky);
  const skyK = 1.0 + 0.08 * skyRatio;
  const lowSun = 1 - skyRatio;
  tmpAmbDay.r *= skyK * (1 - 0.08 * lowSun);
  tmpAmbDay.g *= skyK * (1 - 0.02 * lowSun);
  tmpAmbDay.b *= skyK * (1 + 0.06 * lowSun);
  out.uSkyColor.value.copy(tmpAmbNight).lerp(tmpAmbDay, day).multiplyScalar(cfg.hemiIntensity);
  out.uGroundColor.value.copy(tmpGroundNight).lerp(tmpGroundDay, day).multiplyScalar(cfg.hemiIntensity);
  // CP10 step 1: Lambert sun bounce off the average ground: radiance up =
  // albedo * keyColor * max(sunDir.y, 0) * bounceK. keyColor/sky/ground uniforms
  // are radiance-like (outgoing = albedo * uniform), so no extra 1/pi here.
  const sunUp = Math.max(out.uSunDir.value.y, 0) * day;
  tmpBounce.copy(out.uKeyColor.value).multiplyScalar(sunUp * cfg.groundAlbedo * cfg.bounceK);
  out.uGroundColor.value.setRGB(
    Math.max(out.uGroundColor.value.r, tmpBounce.r),
    Math.max(out.uGroundColor.value.g, tmpBounce.g),
    Math.max(out.uGroundColor.value.b, tmpBounce.b)
  );
  // cloud radiance: the sheet is lit by the same key as the ground - so a
  // moonlit night silvers the cloud base - but scaled, because 2 km up there is
  // no haze between the sun and the cloud and the sheet is seen against the sky.
  out.uCloudLit.value.copy(out.uKeyColor.value).multiplyScalar(CLOUD_V1.sunScale);
  out.uCloudAmbient.value
    .copy(out.uSkyColor.value)
    .multiplyScalar(CLOUD_V1.ambientScale * Math.max(out.uDay.value, 0.15));

  out.uSkyParams.value.set(sky.turbidity, sky.rayleigh, sky.mieCoefficient, sky.mieDirectionalG);
  out.uSkyTune.value.set(sky.sunBrightness, sky.skyExposure, sky.nightAmount, sky.starAmount);
  out.uSkyMoon.value = sky.moonAmount;
  out.uFogDensity.value = cfg.fogDensity;
  out.uFogHeight.value.set(cfg.fogBaseY, cfg.fogHeightScaleM);
  // RL2.11d: 1 = the fog colour reads the cloud sheet's low-pass mean. The
  // `?tk=FOGCLOUD` arm pins it to 0 (the pre-RL2.11d plate); the URL never changes
  // inside a run, so the kill read happens once, at module load.
  out.uFogCloudMean.value = !FOGCLOUD_FULL_ARM && FOG_V1.cloudInFog === 'mean' ? 1 : 0;
  out.uExposure.value = cfg.exposureDay + (cfg.exposureNight - cfg.exposureDay) * (1 - day);
  return out;
}

/** What the air of a famous place does to the light (config/placeScenes.ts); ones everywhere else. */
export const PLACE_LIGHT: { sun: readonly [number, number, number]; fill: number } = { sun: [1, 1, 1], fill: 1 };

/** System wrapper: re-derives the rig every frame (cheap, allocation-free) so
 * GUI edits to LIGHT_V1/SKY_V1 apply immediately, and mirrors the result into
 * the three.js lights that later standard materials (rocks, vegetation) use. */
export function createLightSystem(
  scene: THREE.Scene,
  params: Params,
  // CP1.12: the default is the page's rig (LIGHT_V1 live, + the realism overlay in
  // real mode), resolved once here at boot - not per frame, and never by mutating
  // LIGHT_V1. A caller may still pass a tuning object explicitly (light.test.ts).
  cfg: LightTuning = lightFor(),
  sky: SkyTuning = SKY_V1,
  colors: LightColors = lightColorsFor()
): System {
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
  scene.add(sun, hemi);
  let elapsed = 0;

  return {
    name: 'light',
    update(dt: number): void {
      elapsed += dt;
      updateLightState(params.timeOfDay, cfg, sky, elapsed, U, colors);
      const s = PLACE_LIGHT.sun;
      U.uKeyColor.value.r *= s[0]; U.uKeyColor.value.g *= s[1]; U.uKeyColor.value.b *= s[2];
      U.uSkyColor.value.multiplyScalar(PLACE_LIGHT.fill);
      setFogHour(params.timeOfDay * 24);
      // the colours already carry their intensity, so intensity stays 1
      sun.position.copy(U.uKeyDir.value).multiplyScalar(400);
      sun.color.copy(U.uKeyColor.value);
      hemi.color.copy(U.uSkyColor.value);
      hemi.groundColor.copy(U.uGroundColor.value);
    },
    dispose(): void {
      scene.remove(sun, hemi);
    }
  };
}
