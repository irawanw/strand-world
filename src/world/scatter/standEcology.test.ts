/* standEcology.test.ts - the size pick's contract: clamped curves, non-negative weights,
 * position-only determinism, ecology gradients, and a bit-exact ?eco=0 fallback. */
import { describe, expect, it } from 'vitest';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';
import { baseShares, buildInterior, calibrateShares, curve, ecoPick, ecoWeights, type EcoCtx, type EcoRow, type EcologyRows } from './standEcology';

const eco: EcologyRows = { ...FOREST_WALK_LAB.trees.ecology, on: true } as EcologyRows;
const rows: EcoRow[] = [
  { row: { size: 'medium' }, weight: 0.45 },
  { row: { size: 'big' }, weight: 0.3 },
  { row: { size: 'veryBig' }, weight: 0.1 }
];
const ctx = (age: number, relief: number, slope: number, interior: number): EcoCtx => ({
  age: () => age, relief: () => relief, slopeDeg: () => slope, interior: () => interior
});

describe('stand ecology', () => {
  it('clamps and interpolates a piecewise curve', () => {
    const p = [[0, 2], [0.5, 1], [1, 0]] as const;
    expect(curve(p, -3)).toBe(2);
    expect(curve(p, 0.25)).toBe(1.5);
    expect(curve(p, 4)).toBe(0);
    expect(curve([], 0.5)).toBe(1);
  });

  it('keeps every weight non-negative and the pick deterministic in (x,z,u)', () => {
    const c = ctx(0.7, -6, 12, 0.8);
    expect(ecoWeights(rows, eco, c, 3, 4).every((w) => w >= 0 && Number.isFinite(w))).toBe(true);
    const a = ecoPick(rows, eco, c, 3, 4, 0.37);
    expect(ecoPick(rows, eco, c, 3, 4, 0.37)).toBe(a);
  });

  it('prefers veryBig in an old moist interior and medium on a young steep edge', () => {
    const c = (a: number, r: number, s: number, i: number): number[] => {
      const counts = [0, 0, 0];
      for (let k = 0; k < 200; k++) counts[ecoPick(rows, eco, ctx(a, r, s, i), 1, 2, (k + 0.5) / 200)]!++;
      return counts;
    };
    const oldValley = c(0.9, -8, 12, 1), youngEdge = c(0.05, 8, 32, 0);
    expect(oldValley[2]!).toBeGreaterThan(oldValley[0]! * 3);
    expect(youngEdge[0]!).toBeGreaterThan(youngEdge[2]! * 3);
  });

  it('the off arm is the old cumulative-weight pick', () => {
    const off = { ...eco, on: false }, c = ctx(0.9, -8, 12, 1);
    for (const u of [0, 0.1, 0.44, 0.45, 0.75, 0.85, 0.999]) {
      let acc = 0, want = rows.length - 1;
      const total = rows.reduce((a, m) => a + m.weight, 0);
      for (let i = 0; i < rows.length; i++) {
        acc += rows[i]!.weight / total;
        if (u < acc) { want = i; break; }
      }
      expect(ecoPick(rows, off, c, 1, 2, u)).toBe(want);
    }
  });

  it('calibration holds the old size shares on a fake field', () => {
    const rows: EcoRow[] = [
      { row: { size: 'medium' }, weight: 0.45 },
      { row: { size: 'big' }, weight: 0.3 },
      { row: { size: 'veryBig' }, weight: 0.1 }
    ];
    const flat = { medium: [[0, 1], [1, 1]] as const, big: [[0, 1], [1, 1]] as const, veryBig: [[0, 1], [1, 1]] as const };
    const simple: EcologyRows = { ...eco, age: flat, relief: flat, slopeDeg: flat, interior: flat };
    const c = ctx(0.5, 0, 20, 0.5);
    const sites: [number, number][] = [];
    for (let i = 0; i < 400; i++) sites.push([(i % 20) * 7, Math.floor(i / 20) * 7]);
    const cal = calibrateShares(rows, simple, c, sites);
    const want = baseShares(rows), sums = [0, 0, 0];
    for (const [x, z] of sites) {
      const w = ecoWeights(rows, simple, c, x, z, cal);
      for (let i = 0; i < 3; i++) sums[i] = sums[i]! + w[i]!;
    }
    const total = sums.reduce((a, b) => a + b, 0);
    for (let i = 0; i < 3; i++) expect(Math.abs(sums[i]! / total - want[i]!)).toBeLessThan(0.01);
  });

  it('interior grows with the local site count and saturates at one', () => {
    const rec = new Float32Array(100 * 6);
    for (let i = 0; i < 100; i++) { rec[i * 6] = (i % 10) * 5; rec[i * 6 + 2] = Math.floor(i / 10) * 5; }
    const f = buildInterior(rec, 6, 16, 40, 100);
    expect(f(22, 22)).toBe(1);
    expect(f(2000, 2000)).toBe(0);
  });
});
