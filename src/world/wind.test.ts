/* wind.test.ts - the wind contract: analytic hand values, the mean-speed
 * invariant the whole weather phase depends on, the gust bounds, the downwind
 * advection, and determinism from the seed.
 * Run with `npm run check` (vitest). The pinned gust values are a regression pin
 * on the seeded lattice: if they move, the wind of every saved world moved. */
import { describe, expect, it } from 'vitest';
import { WindV1 } from './wind';
import type { WindTuning } from '../config/wind';

const BASE: WindTuning = { dirDeg: 0, speedMps: 8, gustAmp: 0.5, noiseScalePerM: 0.004 };

// typed tuples, so destructured x/z are numbers under noUncheckedIndexedAccess
const POINTS: [number, number][] = [
  [0, 0],
  [-3211, 4096],
  [777, -123]
];

describe('wind v1', () => {
  it('is exactly base dir x speed where the gust field is switched off', () => {
    const still = { ...BASE, gustAmp: 0 };
    const w = new WindV1(7, still);
    for (const [x, z] of POINTS) {
      const s = w.windAt(x, z, 12.5);
      expect(s.x).toBeCloseTo(0, 12);
      expect(s.z).toBeCloseTo(-8, 12); // heading 0 = north = -Z
      expect(s.speed).toBeCloseTo(8, 12);
    }
  });

  it('points where the heading says at three hand values', () => {
    const still = { ...BASE, gustAmp: 0 };
    const east = new WindV1(7, { ...still, dirDeg: 90 });
    const ssw = new WindV1(7, { ...still, dirDeg: 202.5 });
    const e = east.windAt(100, -100, 3);
    expect(e.x).toBeCloseTo(8, 12);
    expect(e.z).toBeCloseTo(0, 12);
    const s = ssw.windAt(100, -100, 3);
    // 202.5 deg from north toward east: both components negative, |v| = 8
    expect(s.x).toBeCloseTo(8 * Math.sin(202.5 * (Math.PI / 180)), 10);
    expect(s.z).toBeCloseTo(-8 * Math.cos(202.5 * (Math.PI / 180)), 10);
  });

  it('gusts within +/- gustAmp of the mean and never reverses', () => {
    const w = new WindV1(7, BASE);
    const dir = { x: 0, z: 0 };
    w.baseDir(dir);
    for (let i = 0; i < 4000; i++) {
      const x = (i % 100) * 53 - 2600;
      const z = Math.floor(i / 100) * 61 - 1200;
      const s = w.windAt(x, z, i * 0.37);
      expect(s.gust).toBeGreaterThanOrEqual(-1);
      expect(s.gust).toBeLessThanOrEqual(1);
      expect(s.speed).toBeGreaterThanOrEqual(8 * 0.5 - 1e-9);
      expect(s.speed).toBeLessThanOrEqual(8 * 1.5 + 1e-9);
      // magnitude-only modulation: the velocity stays parallel to the heading
      expect(Math.abs(s.x * dir.z - s.z * dir.x)).toBeLessThan(1e-9);
    }
  });

  it('averages to the base speed over a 4 km grid (the mean-speed invariant)', () => {
    const w = new WindV1(7, BASE);
    let sum = 0;
    const n = 128 * 128;
    for (let i = 0; i < 128; i++) {
      for (let j = 0; j < 128; j++) {
        sum += w.windAt(i * 31 - 2000, j * 31 - 2000, 40).speed;
      }
    }
    expect(sum / n).toBeCloseTo(BASE.speedMps, 1);
  });

  it('drifts downwind at the mean speed', () => {
    const w = new WindV1(7, BASE);
    const d = w.baseDir({ x: 0, z: 0 });
    const dt = 4; // seconds
    const adv = BASE.speedMps * dt;
    // the gust at p now is the gust at p + wind*dt a moment later: pure advection
    // typed tuples: noUncheckedIndexedAccess would make a bare array literal
    // destructure to number | undefined
    const advPoints: [number, number][] = [
      [0, 0],
      [-1900, 2400],
      [820, -640]
    ];
    for (const [x, z] of advPoints) {
      expect(w.gustAt(x + d.x * adv, z + d.z * adv, dt)).toBeCloseTo(w.gustAt(x, z, 0), 4);
    }
  });

  it('is deterministic in the seed, and the seed changes the field', () => {
    const a = new WindV1(7, BASE);
    const b = new WindV1(7, BASE);
    const c = new WindV1(8, BASE);
    expect(a.gustAt(-1234, 567, 9.5)).toBe(b.gustAt(-1234, 567, 9.5));
    expect(a.gustAt(-1234, 567, 9.5)).not.toBe(c.gustAt(-1234, 567, 9.5));
  });

  it('pins the seeded lattice at three points (regression)', () => {
    const w = new WindV1(7, { ...BASE, dirDeg: 245, speedMps: 6, noiseScalePerM: 0.004 });
    expect(w.gustAt(-6392, 4208, 0)).toBeCloseTo(0.593889, 6);
    expect(w.gustAt(2346, -2653, 30)).toBeCloseTo(-0.367168, 6);
    expect(w.windAt(-2000, -3600, 12.5).speed).toBeCloseTo(3.848407, 6);
  });
});
