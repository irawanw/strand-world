/* mossTipsTile.test.ts - pins the CPU tips-tile bake (world/materials/
 * mossTipsTile.ts): determinism, the periodic edge, ranges, and a perf smoke.
 * The bake is the ground shader's only moss-tips source,
 * so a byte change here is a visible change on screen - same contract as the
 * fieldJob checksum test. */

import { describe, expect, it } from 'vitest';

import {
  TILE_M,
  TILE_N,
  bakeTipsTile,
  mossTipsAt,
} from './mossTipsTile';

describe('mossTipsTile', () => {
  it('tiles seamlessly: the field repeats with period TILE_M', () => {
    for (const [x, z] of [
      [0.013, 0.577],
      [0.36, 0.18],
      [-1.23, 4.56],
      [0.7199, 0.0001]
    ] as [number, number][]) {
      expect(mossTipsAt(x + TILE_M, z)).toBeCloseTo(mossTipsAt(x, z), 12);
      expect(mossTipsAt(x, z + TILE_M)).toBeCloseTo(mossTipsAt(x, z), 12);
    }
  });

  it('no seam: crossing the tile edge moves the field smoothly', () => {
    // A wrapped-lattice bug shows as a discontinuity at x = TILE_M: sample
    // across the edge at 1 mm steps; the tips field (2 cm min feature) can
    // never jump more than this per millimetre.
    const steps = 40;
    for (let k = 0; k < steps; k++) {
      const x = TILE_M - 0.004 + (k * 0.008) / steps;
      const dz = Math.abs(mossTipsAt(x + 0.0002, 0.31) - mossTipsAt(x, 0.31));
      expect(dz).toBeLessThan(0.2);
    }
  });
  it('bake is deterministic and in range, with a sane mean', () => {
    const t0 = performance.now();
    const a = bakeTipsTile(64);
    const b = bakeTipsTile(64);
    expect(performance.now() - t0).toBeLessThan(400);
    expect(a).toEqual(b);
    let min = 255;
    let max = 0;
    let sum = 0;
    for (const v of a) {
      min = Math.min(min, v);
      max = Math.max(max, v);
      sum += v;
    }
    expect(min).toBeGreaterThan(0);
    expect(max).toBeLessThan(255);
    const mean = sum / a.length / 255;
    expect(mean).toBeGreaterThan(0.15);
    expect(mean).toBeLessThan(0.5);
  });

  it('full tile is a multiple of every tips scale (no seam by construction)', () => {
    for (const s of [0.09, 0.04, 0.02]) {
      expect(Math.abs(TILE_M / s - Math.round(TILE_M / s))).toBeLessThan(1e-9);
    }
    expect(TILE_N).toBeGreaterThanOrEqual(256);
  });
});
