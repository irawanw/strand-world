/* fade.test.ts - OAK3-LOD L2: the HARD RULE and the no-breathe gate, checked for every slice. */
import { describe, expect, it } from 'vitest';
import { lodLeafScale, SWAP_WINDOW } from './fade';

describe('short area-preserving level swap', () => {
  it('leaving² + arriving² == 1 for every t and hash (crown area never drops)', () => {
    for (const [from, to] of [[0, 1], [1, 0], [1, 2]] as ReadonlyArray<readonly [number, number]>) {
      for (let i = 0; i <= 200; i++) {
        const t = i / 100;
        for (let j = 0; j <= 20; j++) {
          const h = j / 20;
          const a = lodLeafScale(t, from, to, h, from);
          const b = lodLeafScale(t, from, to, h, to);
          expect(a * a + b * b).toBeCloseTo(1, 5);
        }
      }
    }
  });

  it('at t >= 1 the target tier owns every leaf, whatever its hash', () => {
    for (let j = 0; j <= 20; j++) {
      expect(lodLeafScale(1, 0, 1, j / 20, 0)).toBe(0);
      expect(lodLeafScale(1, 0, 1, j / 20, 1)).toBe(1);
    }
  });

  it('from == to keeps the tier fully drawn (no bare tree)', () => {
    for (let i = 0; i <= 100; i++) {
      expect(lodLeafScale(i / 100, 1, 1, i / 100, 1)).toBe(1);
      expect(lodLeafScale(i / 100, 1, 1, i / 100, 0)).toBe(0);
    }
  });

  it('only ~SWAP_WINDOW of leaves are mid-swap in any frame', () => {
    const t = 0.5;
    let mid = 0;
    for (let j = 0; j < 1000; j++) {
      const h = j / 1000;
      const b = lodLeafScale(t, 0, 1, h, 1);
      if (b > 0.001 && b < 0.999) mid++;
    }
    expect(mid / 1000).toBeLessThan(SWAP_WINDOW * 1.5);
  });
});
