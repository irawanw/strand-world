/* placeSquare.test.ts - P3a: deterministic placement, no water, count table, byte-hash. */
import { describe, expect, it } from 'vitest';
import { placeSquare, hash3, INSTANCE_STRIDE, I } from './placeSquare';
import { WORLD_POC } from '../../../config/worldPoc';

const opts = (seed = 7) => ({
  seed,
  // simple inland slope: dry everywhere above sea level, lake in one corner
  heightAt: (x: number, z: number) => 2 + (x - WORLD_POC.x0) * 0.002 + (z - WORLD_POC.z0) * 0.001,
  waterAt: (x: number, z: number) => x < WORLD_POC.x0 + 200 && z < WORLD_POC.z0 + 200
});

describe('placeSquare', () => {
  it('hash3 is integer-deterministic and in [0,1)', () => {
    expect(hash3(1, 2, 3)).toBe(hash3(1, 2, 3));
    for (const [a, b, s] of [[0, 0, 0], [7, 9, 11], [-3, 4, 22]]) {
      const v = hash3(a!, b!, s!);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('same seed => byte-identical instance array + hash', () => {
    const a = placeSquare(opts()), b = placeSquare(opts());
    expect(a.hash).toBe(b.hash);
    expect(Array.from(a.instances)).toEqual(Array.from(b.instances));
    expect(a.count).toBe(a.instances.length / INSTANCE_STRIDE);
  }, 30000);

  it('different seeds give different hashes', () => {
    expect(placeSquare(opts(7)).hash).not.toBe(placeSquare(opts(8)).hash);
  }, 30000);

  it('emits a count table and only dry, in-square instances', () => {
    const r = placeSquare(opts());
    expect(r.count).toBeGreaterThan(100);
    expect(Object.keys(r.counts).sort()).toEqual(['k0', 'k1', 'k2', 'k3']);
    for (let i = 0; i < r.count; i++) {
      const o = i * INSTANCE_STRIDE;
      const x = r.instances[o + I.X]!, z = r.instances[o + I.Z]!;
      expect(x).toBeGreaterThanOrEqual(WORLD_POC.x0);
      expect(x).toBeLessThan(WORLD_POC.x0 + WORLD_POC.size);
      expect(z).toBeGreaterThanOrEqual(WORLD_POC.z0);
      expect(z).toBeLessThan(WORLD_POC.z0 + WORLD_POC.size);
      // the test water corner must be empty
      expect(x >= WORLD_POC.x0 + 200 || z >= WORLD_POC.z0 + 200).toBe(true);
    }
  }, 30000);
});
