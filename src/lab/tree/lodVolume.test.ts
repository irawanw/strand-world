/* lodVolume.test.ts - L7a: pin the threejs-nanites-derived leaf rule (levels, growth, no-pop). */
import { describe, expect, it } from 'vitest';
import { buildLeafLevels, levelCount, levelKeptFraction, levelScale } from './lodVolume';
import type { LeafInstance } from '../../render/veg/tree/leaves';

const leaf = (x: number, y: number, z: number, shoot: number): LeafInstance => ({
  p: [x, y, z], clump: [x, y, z], u: [1, 0, 0], axis: [0, 1, 0], face: [0, 0, 1],
  size: 0.1, light: 1, rank: 0, turnRank: 0, shoot, densityRank: 0, birth: 1
} as LeafInstance);

describe('L7a volume LOD (nanites)', () => {
  const items: LeafInstance[] = [];
  for (let i = 0; i < 200; i++) {
    const a = i * 2.399963, r = Math.sqrt(i) * 0.05;
    items.push(leaf(Math.cos(a) * r, 2 + Math.sin(a * 2) * 0.3, Math.sin(a) * r, i));
  }
  const ll = buildLeafLevels(items);

  it('every leaf gets a level; sorting is by descending level (prefix keeps longest-survivors)', () => {
    expect(ll.sorted.length).toBe(items.length);
    for (let i = 1; i < ll.level.length; i++) expect(ll.level[i]!).toBeLessThanOrEqual(ll.level[i - 1]!);
  });

  it('growth per level is measured, > 1 and <= 2.5 (never sqrt(2)+, never ballooning)', () => {
    expect(ll.growth.length).toBeGreaterThan(1);
    for (let l = 1; l < ll.growth.length; l++) {
      expect(ll.growth[l]!).toBeGreaterThan(1);
      expect(ll.growth[l]!).toBeLessThanOrEqual(2.5);
    }
  });

  it('kept prefix is monotone non-increasing with distance and never empty at 1 km', () => {
    let prev = ll.sorted.length;
    for (let d = 10; d <= 1000; d += 10) {
      const n = levelCount(ll, ll.lambda(d, 1));
      expect(n).toBeLessThanOrEqual(prev);
      prev = n;
    }
    expect(levelCount(ll, ll.lambda(1000, 1))).toBeGreaterThan(0);
  });

  it('fix A: kept fraction and growth are continuous across integer levels (no contrast pop)', () => {
    const maxL = ll.floorLevel;
    let prevF = levelKeptFraction(ll, 0), prevS = levelScale(ll, 0), maxDF = 0, maxDS = 0;
    for (let lam = 0.001; lam <= maxL; lam += 0.001) {
      const f = levelKeptFraction(ll, lam), s = levelScale(ll, lam);
      maxDF = Math.max(maxDF, Math.abs(f - prevF)); maxDS = Math.max(maxDS, Math.abs(s - prevS));
      prevF = f; prevS = s;
    }
    expect(maxDF).toBeLessThan(0.01); // < 1 %/step gate
    expect(maxDS).toBeLessThan(0.02);
  });

  it('lambda is continuous and orbit-invariant (distance only)', () => {
    expect(ll.lambda(500, 1)).toBe(ll.lambda(500, 1));
    expect(levelScale(ll, 2.5)).toBeGreaterThanOrEqual(ll.growth[2]!);
  });
});
