/* scene.test.ts - HAB H2a: the pure forestRecords source must agree with SI's makePolicyScene.
 * Invariants: same tree sites, stride 6, y from heightAt, cut/seaLevel drop sites, no RNG drift. */
import { describe, it, expect } from 'vitest';
import { forestRecords, makePolicyScene, FOREST_CENTRE, FAR_TREE_VARIANT,
  FOREST_RECORD_STRIDE } from './scene';

describe('forestRecords / SI shared tree source', () => {
  it('sites and count match makePolicyScene exactly', () => {
    const rec = forestRecords(() => 12.5, { seaLevel: 0 });
    const pol = makePolicyScene(FOREST_CENTRE[0], FOREST_CENTRE[1]);
    expect(rec.length / FOREST_RECORD_STRIDE).toBe(pol.counts.tree);
    for (let i = 0; i < Math.min(8, pol.counts.tree!); i++) {
      const x = (pol.box[i * 8]! + pol.box[i * 8 + 4]!) * 0.5;
      const z = (pol.box[i * 8 + 2]! + pol.box[i * 8 + 6]!) * 0.5;
      expect(rec[i * FOREST_RECORD_STRIDE]).toBeCloseTo(x, 3);
      expect(rec[i * FOREST_RECORD_STRIDE + 2]).toBeCloseTo(z, 3);
    }
  });

  it('seats y, drops water and cut sites, is deterministic', () => {
    const opts = { seaLevel: 0, cut: (x: number) => x > -1815 && x < -1800 };
    const a = forestRecords((x) => (x < -2000 ? -3 : 7.25), opts);
    const b = forestRecords((x) => (x < -2000 ? -3 : 7.25), opts);
    expect(a.length).toBe(b.length);
    expect(a.length % FOREST_RECORD_STRIDE).toBe(0);
    let bad = 0;
    for (let i = 0; i < a.length; i += FOREST_RECORD_STRIDE) {
      if (a[i + 1] !== 7.25 || a[i + 4] !== 1 || a[i + 5] !== FAR_TREE_VARIANT ||
          a[i + 3]! < 0 || a[i + 3]! >= 2 * Math.PI || a[i] !== b[i]) bad++;
    }
    expect(bad).toBe(0);
    const all = forestRecords(() => 7.25, { seaLevel: 0 });
    expect(all.length).toBeGreaterThan(a.length);
  });
});
