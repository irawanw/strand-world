import { describe, expect, it } from 'vitest';
import { JAVA_PLANTS } from '../../catalog/javaPlants';
import { tierCapsOf } from '../../render/ground/groundNearTiers';
import { growPlume } from './plumeGrass';

describe('plumeGrass', () => {
  const rows = JAVA_PLANTS.filter((p) => p.plume);
  const tris = (r: (typeof rows)[number], i: number): number => growPlume(r.plume!, r.heightM, 5).lods[i]!.leaf.index!.length / 3;
  it('is real geometry: closed index, finite points, as tall as the row says, cheap enough for its cap', () => {
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) { let drawn = 0; for (const [i, { leaf }] of growPlume(row.plume!, row.heightM, 5).lods.entries()) {
      const p = leaf.attrs.position!.data, n = p.length / 3;
      expect([...leaf.index!].every((k) => k < n)).toBe(true);
      for (const a of Object.values(leaf.attrs)) { expect(a.data.length / a.itemSize).toBe(n); expect([...a.data].every(Number.isFinite)).toBe(true); }
      const top = Math.max(...[...p].filter((_, k) => k % 3 === 1));
      expect(top / row.heightM).toBeGreaterThan(0.75); expect(top / row.heightM).toBeLessThan(1.15);
      if (i < 2) drawn += tris(row, i) * tierCapsOf(row, [tris(row, 0), tris(row, 1), tris(row, 1)], false)[i]!;
    } expect(drawn).toBeLessThan(265e3); }
  });
  it('is the same plant every time', () => {
    const a = growPlume(rows[0]!.plume!, 1, 9), b = growPlume(rows[0]!.plume!, 1, 9);
    expect(a.lods[0]!.leaf).toEqual(b.lods[0]!.leaf);
  });
});
