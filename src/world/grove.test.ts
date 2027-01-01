import { afterEach, describe, expect, it } from 'vitest';
import { groveNow, openGrove, plantGrove } from './grove';

const TREES = [{ species: 'a', heightM: 10 }, { species: 'cantigi', heightM: 5 }];
afterEach(() => openGrove(undefined, { x: 0, z: 0 }));

describe('grove', () => {
  it('moves with the place and is gone with it', () => {
    openGrove('Mount Bromo, Indonesia', { x: 0, z: 0 });
    const a = groveNow()!;
    openGrove('Mount Bromo, Indonesia', { x: 1000, z: -500 });
    const b = groveNow()!;
    expect(b.trees[0]!.x - a.trees[0]!.x).toBeCloseTo(1000);
    expect(b.trees[0]!.z - a.trees[0]!.z).toBeCloseTo(-500);
    openGrove('elsewhere', { x: 0, z: 0 });
    expect(groveNow()).toBeNull();
  });
  it('clears the random trees round the terrace and sets its own, real height', () => {
    const g = { x: 0, z: 0, clearM: 20, trees: [{ species: 'cantigi', x: 5, z: 0, tallM: 10 }, { species: 'cantigi', x: 500, z: 0, tallM: 8 }] };
    const wild = Float32Array.from([10, 0, 0, 0, 1, 0, 40, 0, 0, 0, 1, 0]);
    const r = plantGrove(wild, g, (x) => x < 100, TREES, () => 7);
    expect([...r].filter((_, i) => i % 6 === 0)).toEqual([40, 5]);
    expect(r[7]).toBe(7); expect(r[9]).toBeLessThan(6.2832); expect(r[10]).toBe(2); expect(r[11]).toBe(1);
    expect(plantGrove(wild, null, () => true, TREES, () => 0)).toBe(wild);
  });
});
