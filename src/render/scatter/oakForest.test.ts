/* oakForest.test.ts — R2b spacing invariants.
 * Pure-data tests: no three.js, no browser. The count stays 100; the stand grows to
 * fit the crown gap, so "bigger tree = more space" must not become "fewer trees". */
import { describe, expect, it } from 'vitest';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';
import { WATER_V1 } from '../../config/water';
import { crownRadiusM, forestSpec } from './oakForest';

// 6.335 m in MODEL space * 12/25 = 3.041 m on screen (R2c units fix).
const HX = -1815.3, HZ = -4043.3, CROWN_R = 3.041;
const q = new URLSearchParams('lab=fw&seed=7');

function gap(ra: number, rb: number): number {
  const cfg = FOREST_WALK_LAB.spacing;
  return Math.max(cfg.minTrunkGapM, cfg.crownGapFactor * (ra + rb));
}

function walkDistance(x: number, z: number): number {
  const c = FOREST_WALK_LAB.cams[0]!;
  return Math.abs((x - HX) * c.dzM - (z - HZ) * c.dxM) / Math.hypot(c.dxM, c.dzM);
}

describe('S3 shore setback (habitat is data)', () => {
  it('never plants a bole on the sand band, but keeps the slope stand', () => {
    // A fake DEM: everything WEST of the spawn is beach (below sea + setback),
    // everything east is the slope. The same world seed, same count.
    const beachWest = (x: number): number =>
      x < HX ? WATER_V1.seaLevelM + FOREST_WALK_LAB.trees.shoreSetbackM - 1 : 20;
    const before = forestSpec(q, HX, HZ, CROWN_R);
    const after = forestSpec(q, HX, HZ, CROWN_R, beachWest);
    expect(before.positions.some(([x]) => x < HX)).toBe(true);
    expect(after.positions.length).toBeLessThan(before.positions.length);
    expect(after.positions.every(([x]) => x >= HX)).toBe(true);
  });
});

describe('R2b crown spacing at constant count', () => {
  it('plants at least 95 of the 100 trees, in a grown square', () => {
    const spec = forestSpec(q, HX, HZ, CROWN_R);
    expect(spec.count).toBe(100);
    expect(spec.positions.length).toBeGreaterThanOrEqual(95);
    expect(spec.halfM).toBe(Math.ceil(0.5 * Math.sqrt(100 * gap(CROWN_R, CROWN_R) ** 2 / FOREST_WALK_LAB.spacing.pack)));
    expect(spec.halfM).toBeGreaterThan(25);
    for (const [x, z] of spec.positions) {
      expect(Math.abs(x - HX)).toBeLessThanOrEqual(spec.halfM);
      expect(Math.abs(z - HZ)).toBeLessThanOrEqual(spec.halfM);
    }
  });

  it('every placed pair respects the crown gap and the walk line is clear', () => {
    const spec = forestSpec(q, HX, HZ, CROWN_R);
    for (let i = 0; i < spec.positions.length; i++) {
      expect(walkDistance(...spec.positions[i]!)).toBeGreaterThanOrEqual(FOREST_WALK_LAB.spacing.pathClearM - 1e-9);
      for (let j = i + 1; j < spec.positions.length; j++) {
        const [ax, az] = spec.positions[i]!;
        const [bx, bz] = spec.positions[j]!;
        expect(Math.hypot(ax - bx, az - bz)).toBeGreaterThanOrEqual(gap(CROWN_R, CROWN_R) - 1e-9);
      }
    }
  });

  it('measures the crown from leaf anchors, is deterministic, and never exceeds the cap', () => {
    const leaf = (x: number, z: number): { p: [number, number, number] } => ({ p: [x, 3, z] });
    expect(crownRadiusM([leaf(4, 3), leaf(-6, 8)])).toBeCloseTo(10);
    const a = forestSpec(q, HX, HZ, CROWN_R);
    const b = forestSpec(new URLSearchParams('lab=fw&seed=7'), HX, HZ, CROWN_R);
    expect(a.positions).toEqual(b.positions);
    expect(a.positions.length).toBeLessThanOrEqual(a.count);
    expect(forestSpec(new URLSearchParams('lab=fw&seed=8'), HX, HZ, CROWN_R).positions).not.toEqual(a.positions);
  });
});
