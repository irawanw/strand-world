/* light.test.ts - the light rig is a pure function of
 * (timeOfDay, LIGHT_V1, SKY_V1, elapsed) and its outputs are exactly what the
 * terrain and sky shaders consume. Behaviours pinned (all observable downstream,
 * not implementation detail):
 *  1. the day factor stays in [nightFloor, 1], saturates at noon and equals
 *     dayBias on the horizon, so the sun never vanishes and dawn is a ramp;
 *  2. the key light is the sun by day and flips ABOVE the horizon at night (the
 *     moon), with a cool tint - a night scene lit from below is the bug;
 *  3. exposure follows the day factor (night is an exposure problem);
 *  4. the sky-model uniforms mirror SKY_V1 every frame, so a GUI edit re-tints
 *     the sky on the next frame;
 *  5. the rig writes INTO the uniform values it was given (step 0: materials
 *     spread the shared object, so replacing a value would un-share it);
 *  6. the three.js lights get the same numbers as the shader uniforms. */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createLightSystem, dayFactor, lightColorsFor, lightFor, updateLightState } from './light';
import { LIGHT_COLORS, LIGHT_V1, type LightTuning } from '../config/lighting';
import { REAL_V1, armReal } from '../config/realism';
import { U, createSharedUniforms } from './shared/uniforms';
import type { Params } from '../app/params';
import { SKY_V1, type SkyTuning } from '../config/sky';
import { solarElevationSin } from './sky/skyModel';
import { createTerrainMaterial } from './terrain/terrainMaterial';

const cfg: LightTuning = { ...LIGHT_V1 };
const sky: SkyTuning = { ...SKY_V1 };

/** An isolated copy of the shared uniforms: tests must not fight over `U`. */
const makeTargets = () => createSharedUniforms();

/** The hour where the sun crosses the horizon at this latitude/declination. */
const HORIZON = 0.2218; // ~05:19 local solar time at 45 N, +10 declination

describe('day factor', () => {
  it('stays inside [nightFloor, 1] for every elevation', () => {
    for (let s = -1; s <= 1; s += 0.01) {
      const d = dayFactor(s, cfg);
      expect(d).toBeGreaterThanOrEqual(cfg.nightFloor);
      expect(d).toBeLessThanOrEqual(1);
    }
  });
  it('never jumps: the key light is out while it turns from the sun to the moon', () => {
    let was: number[] | null = null;
    for (let t = 0.2; t < 0.3; t += 0.0001) {
      const u = updateLightState(t, cfg, sky, 0, makeTargets()), d = u.uKeyDir.value, c = u.uKeyColor.value;
      const lit = [d.x, d.y, d.z].flatMap((v) => [v * c.r, v * c.b]);
      if (was) for (let i = 0; i < lit.length; i++) expect(Math.abs(lit[i]! - was[i]!)).toBeLessThan(0.05);
      was = lit;
    }
  });

  it('saturates at noon, sits at nightFloor deep at night, equals dayBias at the horizon', () => {
    expect(dayFactor(solarElevationSin(0.5, sky), cfg)).toBe(1);
    expect(dayFactor(solarElevationSin(0.0, sky), cfg)).toBe(cfg.nightFloor);
    expect(dayFactor(solarElevationSin(HORIZON, sky), cfg)).toBeCloseTo(cfg.dayBias, 2);
  });
});

describe('updateLightState', () => {
  it('puts the key on the sun while it is up and above the horizon when it is not', () => {
    const noon = updateLightState(0.5, cfg, sky, 0, makeTargets());
    expect(noon.uSunDir.value.y).toBeGreaterThan(0.5);
    expect(noon.uNight.value).toBe(0);
    expect(noon.uKeyDir.value.dot(noon.uSunDir.value)).toBeCloseTo(1, 5);

    const midnight = updateLightState(0, cfg, sky, 0, makeTargets());
    expect(midnight.uSunDir.value.y).toBeLessThan(-0.4); // sun well below
    expect(midnight.uNight.value).toBe(1);
    expect(midnight.uKeyDir.value.y).toBeGreaterThan(0.4); // the moon is up
    expect(midnight.uKeyDir.value.dot(midnight.uSunDir.value)).toBeCloseTo(-1, 5);
    // moonlight is cool: blue-dominant, and dimmer than the day sun
    expect(midnight.uKeyColor.value.b).toBeGreaterThan(midnight.uKeyColor.value.r);
    expect(midnight.uKeyColor.value.getHSL({ h: 0, s: 0, l: 0 }).h).toBeGreaterThan(0.55);
    expect(midnight.uKeyColor.value.getHex()).toBeLessThan(0xffffff);
  });

  it('keeps the sun red-dominant and the ambient blue-dominant at dusk', () => {
    const dusk = updateLightState(HORIZON + 0.01, cfg, sky, 0, makeTargets());
    expect(dusk.uKeyColor.value.r).toBeGreaterThan(dusk.uKeyColor.value.b);
    expect(dusk.uSkyColor.value.b).toBeGreaterThan(dusk.uSkyColor.value.r);
  });

  it('raises exposure as the sun sets', () => {
    const noon = updateLightState(0.5, cfg, sky, 0, makeTargets());
    const midnight = updateLightState(0, cfg, sky, 0, makeTargets());
    expect(noon.uExposure.value).toBeCloseTo(cfg.exposureDay, 3);
    // deep night sits at the nightFloor day factor, not at 0
    expect(midnight.uExposure.value).toBeCloseTo(
      cfg.exposureDay + (cfg.exposureNight - cfg.exposureDay) * (1 - cfg.nightFloor),
      3
    );
    expect(midnight.uExposure.value).toBeGreaterThan(noon.uExposure.value);
  });

  it('mirrors SKY_V1 and LIGHT_V1 into the uniforms and reacts to a GUI edit', () => {
    const s = updateLightState(0.5, cfg, sky, 0, makeTargets());
    expect(s.uSkyParams.value.toArray()).toEqual([
      sky.turbidity,
      sky.rayleigh,
      sky.mieCoefficient,
      sky.mieDirectionalG
    ]);
    expect(s.uSkyTune.value.toArray()).toEqual([
      sky.sunBrightness,
      sky.skyExposure,
      sky.nightAmount,
      sky.starAmount
    ]);
    expect(s.uSkyMoon.value).toBe(sky.moonAmount);
    expect(s.uFogDensity.value).toBe(cfg.fogDensity);
    expect(s.uFogHeight.value.toArray()).toEqual([cfg.fogBaseY, cfg.fogHeightScaleM]);

    const live: SkyTuning = { ...sky, rayleigh: 3.5, moonAmount: 0 };
    const again = updateLightState(0.5, cfg, live, 0, s);
    expect(again.uSkyParams.value.y).toBe(3.5);
    expect(again.uSkyMoon.value).toBe(0);

    // the fog knobs ride the same path: a GUI edit must reach the shader next frame
    const foggy: LightTuning = { ...cfg, fogDensity: 0.001, fogBaseY: 120, fogHeightScaleM: 40 };
    const fog = updateLightState(0.5, foggy, sky, 0, s);
    expect(fog.uFogDensity.value).toBe(0.001);
    expect(fog.uFogHeight.value.toArray()).toEqual([120, 40]);
  });

  it('carries the clock so one write per frame covers uTime too', () => {
    const s = updateLightState(0.5, cfg, sky, 12.5, makeTargets());
    expect(s.uTime.value).toBe(12.5);
  });

  it('CP10: sun bounce scales with groundAlbedo/bounceK and the sky term darkens/blues at low sun', () => {
    const hi = updateLightState(0.5, cfg, sky, 0, makeTargets());
    const lo = updateLightState(0.35, cfg, sky, 0, makeTargets());
    // noon bounce > 8.4 h bounce
    const lum = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    expect(hi.uGroundColor.value.r).toBeGreaterThan(lo.uGroundColor.value.r);
    expect(lum(hi.uSkyColor.value)).toBeGreaterThan(lum(lo.uSkyColor.value));
    // bounceK / groundAlbedo move the ground fill only
    const zero = { ...cfg, bounceK: 0 };
    const noB = updateLightState(0.35, zero, sky, 0, makeTargets());
    expect(noB.uGroundColor.value.r).toBeLessThan(lo.uGroundColor.value.r);
    // night keeps the floor, no sun bounce
    const night = updateLightState(0, cfg, sky, 0, makeTargets());
    const floorN = new THREE.Color(LIGHT_COLORS.groundNight)
      .lerp(new THREE.Color(LIGHT_COLORS.groundDay), night.uDay.value).multiplyScalar(cfg.hemiIntensity);
    expect(night.uGroundColor.value.r).toBeCloseTo(floorN.r, 5);
  });

  it('writes in place: no uniform value object is ever replaced', () => {
    const s = makeTargets();
    const before = new Map(Object.entries(s).map(([k, u]) => [k, u.value]));
    updateLightState(0.25, cfg, sky, 1, s);
    for (const [k, u] of Object.entries(s)) {
      if (typeof u.value === 'number') continue; // scalars legitimately change
      // identity, not deep equality: a replaced Vector3 would silently
      // un-share the value from every material that spread it
      expect(u.value, `${k} was replaced instead of written into`).toBe(before.get(k));
    }
  });

  it('is deterministic: the same hour gives the same rig', () => {
    const a = updateLightState(0.31, cfg, sky, 0, makeTargets());
    const b = updateLightState(0.31, cfg, sky, 0, makeTargets());
    expect(a.uSunDir.value.equals(b.uSunDir.value)).toBe(true);
    expect(a.uKeyColor.value.getHex()).toBe(b.uKeyColor.value.getHex());
    expect(a.uSkyColor.value.getHex()).toBe(b.uSkyColor.value.getHex());
  });
});

describe('the shared uniform object (PW1 step 0)', () => {
  it('is spread by reference into a terrain material, not copied', () => {
    const tex = () => new THREE.Texture();
    const t = createTerrainMaterial(tex(), tex(), tex(), tex(), tex());
    // identity, not equality: a copied value would shade under a stale sky
    expect(t.u.uSunDir).toBe(U.uSunDir);
    expect(t.u.uKeyColor).toBe(U.uKeyColor);
    expect(t.u.uSkyParams).toBe(U.uSkyParams);
    expect(t.u.uFogDensity).toBe(U.uFogDensity);
    // and one write reaches the material without touching it
    updateLightState(0, cfg, sky, 0, U);
    expect((t.u.uKeyDir.value as THREE.Vector3).y).toBeGreaterThan(0.4);
  });
});

describe('createLightSystem', () => {
  it('mirrors the rig into the three.js lights the later materials will use', () => {
    const scene = new THREE.Scene();
    const sys = createLightSystem(scene, { timeOfDay: 0.35 } as Params);
    sys.update(1 / 60);
    const sun = scene.children.find((o) => o instanceof THREE.DirectionalLight) as THREE.DirectionalLight;
    const hemi = scene.children.find((o) => o instanceof THREE.HemisphereLight) as THREE.HemisphereLight;
    expect(sun.color.getHex()).toBe(U.uKeyColor.value.getHex());
    expect(sun.position.clone().normalize().distanceTo(U.uKeyDir.value)).toBeLessThan(1e-6);
    expect(hemi.color.getHex()).toBe(U.uSkyColor.value.getHex());
    const floor = new THREE.Color(LIGHT_COLORS.groundNight)
      .lerp(new THREE.Color(LIGHT_COLORS.groundDay), U.uDay.value)
      .multiplyScalar(cfg.hemiIntensity);
    const bounce = new THREE.Color().copy(U.uKeyColor.value).multiplyScalar(
      Math.max(U.uSunDir.value.y, 0) * U.uDay.value * cfg.groundAlbedo * cfg.bounceK);
    expect(hemi.groundColor.r).toBeCloseTo(Math.max(floor.r, bounce.r), 5);
    expect(hemi.groundColor.g).toBeCloseTo(Math.max(floor.g, bounce.g), 5);
    expect(hemi.groundColor.b).toBeCloseTo(Math.max(floor.b, bounce.b), 5);
    sys.dispose?.();
    expect(scene.children).toHaveLength(0);
  });
});

describe('lightFor - the CP1.12 realism overlay', () => {
  it('hands the live page plain LIGHT_V1, by reference', () => {
    armReal(false);
    expect(lightFor()).toBe(LIGHT_V1);
  });

  it('spreads the overlay over a COPY in real mode and never touches LIGHT_V1', () => {
    armReal(true);
    const rig = lightFor();
    expect(rig).not.toBe(LIGHT_V1);
    expect(rig.sunIntensity).toBe(REAL_V1.light.sunIntensity);
    expect(rig.hemiIntensity).toBe(REAL_V1.light.hemiIntensity);
    expect(rig.sunTintStrength).toBe(REAL_V1.light.sunTintStrength);
    // Nothing else may ride along: fog and exposure are live-mode knobs and the
    // overlay's type has no field for them (LightOverlayTuning).
    expect(rig.fogDensity).toBe(LIGHT_V1.fogDensity);
    expect(rig.exposureDay).toBe(LIGHT_V1.exposureDay);
    expect(rig.dayRamp).toBe(LIGHT_V1.dayRamp);
    // The live rig object is still exactly what it was at import: the live page
    // reads THAT object every frame, which is what the golden gate proves.
    expect(LIGHT_V1).toEqual(cfg);
    armReal(false);
  });

  it('puts the live rig back under ?rk=LIGHT', () => {
    armReal(true);
    vi.stubGlobal('window', { location: { search: '?rk=light' } });
    expect(lightFor()).toBe(LIGHT_V1);
    vi.unstubAllGlobals();
    armReal(false);
  });
});
describe('lightColorsFor - the CP1.12b sky-ambient overlay', () => {
  it('is the live colour set while real mode is off', () => {
    armReal(false);
    expect(lightColorsFor()).toBe(LIGHT_COLORS);
  });

  it('replaces only ambientDay in real mode, and updateLightState uses it', () => {
    armReal(true);
    const colors = lightColorsFor();
    expect(colors.ambientDay).toBe(REAL_V1.light.ambientDay);
    expect(colors.ambientNight).toBe(LIGHT_COLORS.ambientNight);
    expect(colors.groundDay).toBe(LIGHT_COLORS.groundDay);
    // A cast shadow holds nothing but uSkyColor, so this hex IS the shade's coolness.
    expect(new THREE.Color(colors.ambientDay).b / new THREE.Color(colors.ambientDay).g)
      .toBeGreaterThan(new THREE.Color(LIGHT_COLORS.ambientDay).b / new THREE.Color(LIGHT_COLORS.ambientDay).g);
    armReal(false);
  });
});

