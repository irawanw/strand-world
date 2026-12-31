/* skyModel.test.ts - the CPU solar model behind the sky. These are the
 * numbers the light rig and the shot poses depend on, and a shader cannot show
 * them (the dome only draws the result):
 *  1. the sun is up between ~05:19 and ~18:41 at latitude 45 N / declination
 *     +10, and its direction is unit length at every hour;
 *  2. east in the morning, due south at noon, west in the evening (the world
 *     axes are east = +X, north = -Z, so a wrong sign here would put the sun
 *     behind the wrong shoulder in every sunset shot);
 *  3. air mass 1 at the zenith, ~38 at the horizon, finite below it;
 *  4. the transmittance reddens as the sun falls and the tint keeps its
 *     brightest channel at 1, so brightness stays on the day ramp;
 *  5. nightFactor crosses 0.5 exactly at the horizon. */
import { describe, expect, it } from 'vitest';
import {
  airMass,
  nightFactor,
  solarDirection,
  solarElevationSin,
  sunTransmittance,
  sunTint
} from './skyModel';
import { SKY_V1, type SkyTuning } from '../../config/sky';

const sky: SkyTuning = { ...SKY_V1 };
const v3 = () => ({ x: 0, y: 0, z: 0 });
const len = (v: { x: number; y: number; z: number }): number => Math.hypot(v.x, v.y, v.z);

describe('solar geometry', () => {
  it('keeps the sun direction unit length all day', () => {
    for (let t = 0; t < 1; t += 1 / 96) {
      expect(len(solarDirection(t, sky, v3()))).toBeCloseTo(1, 12);
    }
  });

  it('rises around 05:19 and sets around 18:41 at 45 N, declination +10', () => {
    expect(solarElevationSin(5.32 / 24, sky)).toBeCloseTo(0, 2);
    expect(solarElevationSin(18.68 / 24, sky)).toBeCloseTo(0, 2);
    expect(solarElevationSin(0, sky)).toBeLessThan(-0.4); // midnight: dark
    expect(solarElevationSin(0.5, sky)).toBeGreaterThan(0.7); // noon: ~55 deg
  });

  it('is east in the morning, due south at noon, west in the evening', () => {
    const morning = solarDirection(7 / 24, sky, v3());
    const noon = solarDirection(0.5, sky, v3());
    const evening = solarDirection(17.5 / 24, sky, v3());
    expect(morning.x).toBeGreaterThan(0.9); // +X is east
    expect(morning.y).toBeGreaterThan(0);
    expect(Math.abs(noon.x)).toBeLessThan(1e-6);
    expect(noon.z).toBeGreaterThan(0.5); // +Z is south: the sun crosses the south sky
    expect(evening.x).toBeLessThan(-0.9);
    expect(evening.y).toBeGreaterThan(0.1); // golden hour, still 12 deg up
  });

  it('never doubles back: the azimuth sweeps east -> south -> west monotonically', () => {
    // azimuth from north toward east: 90 deg at sunrise, 180 at noon, 270 at
    // sunset. A sign error on either axis would fold this sweep in half.
    const azimuth = (t: number): number => {
      const d = solarDirection(t, sky, v3());
      return (Math.atan2(d.x, -d.z) + 2 * Math.PI) % (2 * Math.PI);
    };
    // latitude 45 N with declination +10 (northern summer): the sun rises
    // NORTH of east at 75.8 deg and sets at 284.2, symmetric about south.
    const rise = azimuth(0.2218);
    const set = azimuth(0.7782);
    expect(rise).toBeCloseTo((75.8 * Math.PI) / 180, 1);
    expect(set).toBeCloseTo((284.2 * Math.PI) / 180, 1);
    expect(rise + set).toBeCloseTo(2 * Math.PI, 2);
    expect(azimuth(0.5)).toBeCloseTo(Math.PI, 2);
    let prev = -Infinity;
    for (let t = 0.24; t <= 0.76; t += 0.005) {
      const a = azimuth(t);
      expect(a).toBeGreaterThan(prev);
      prev = a;
    }
  });
});

describe('air mass', () => {
  it('is 1 at the zenith, about 26 at the clamp and finite below it', () => {
    // the model clamps the elevation at ~1 deg so sunset stays finite
    expect(airMass(1)).toBeCloseTo(1, 3);
    expect(airMass(0)).toBeGreaterThan(20);
    expect(airMass(0)).toBeLessThan(35);
    expect(airMass(-0.9)).toBeGreaterThan(airMass(1)); // clamped, never NaN
    expect(Number.isFinite(airMass(-1))).toBe(true);
  });
  it('falls monotonically as the sun rises', () => {
    let prev = Infinity;
    for (let s = 0.02; s <= 1; s += 0.02) {
      const am = airMass(s);
      expect(am).toBeLessThan(prev);
      prev = am;
    }
  });
});

describe('sun colour', () => {
  it('dims and reddens toward the horizon', () => {
    const high = sunTransmittance(0.82, sky, v3()); // ~55 deg, our noon
    const low = sunTransmittance(Math.sin((2 * Math.PI) / 180), sky, v3());
    expect(high.x).toBeGreaterThan(low.x);
    expect(high.y).toBeGreaterThan(low.y);
    expect(high.z).toBeGreaterThan(low.z);
    // the blue channel is cut far harder than red
    expect(low.x / low.z).toBeGreaterThan(high.x / high.z);
  });

  it('keeps the brightest channel at 1 so brightness stays on the day ramp', () => {
    for (const s of [-0.5, 0, 0.05, 0.3, 0.82, 1]) {
      const t = sunTint(s, sky, 0.75, v3());
      expect(Math.max(t.x, t.y, t.z)).toBeCloseTo(1, 12);
      expect(t.x).toBeGreaterThanOrEqual(t.y);
      expect(t.y).toBeGreaterThanOrEqual(t.z);
    }
  });

  it('is nearly white at noon and clearly orange at 2 degrees', () => {
    const noon = sunTint(0.82, sky, 0.75, v3());
    const dusk = sunTint(Math.sin((2 * Math.PI) / 180), sky, 0.75, v3());
    expect(noon.y / noon.x).toBeGreaterThan(0.7);
    expect(dusk.y / dusk.x).toBeLessThan(0.5);
  });

  it('strength 0 gives a white sun and strength 1 the full physical hue', () => {
    const white = sunTint(0.2, sky, 0, v3());
    expect(white.x).toBeCloseTo(1);
    expect(white.y).toBeCloseTo(1);
    expect(white.z).toBeCloseTo(1);
    const phys = sunTint(0.2, sky, 1, v3());
    expect(phys.y).toBeLessThan(phys.x);
  });
});

describe('night factor', () => {
  it('is 0 with the sun up, 1 with it well down, 0.5 exactly on the horizon', () => {
    expect(nightFactor(0.2)).toBe(0);
    expect(nightFactor(0.06)).toBe(0);
    expect(nightFactor(-0.06)).toBe(1);
    expect(nightFactor(-0.5)).toBe(1);
    expect(nightFactor(0)).toBeCloseTo(0.5, 5);
  });
  it('rises monotonically as the sun sets', () => {
    let prev = -1;
    for (let s = 0.1; s >= -0.1; s -= 0.005) {
      const n = nightFactor(s);
      expect(n).toBeGreaterThanOrEqual(prev);
      prev = n;
    }
  });
});
