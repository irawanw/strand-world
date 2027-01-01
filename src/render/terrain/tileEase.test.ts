import { describe, expect, it } from 'vitest';
import { floatToHalf, halfToFloat } from '../../core/half';
import { TileEase, type TileArrays } from './tileEase';

const tile = (h: number, n: number): TileArrays => ({
  height: new Float32Array(4).fill(h), heightParent: new Float32Array(4).fill(h),
  normals: [0, 1, 2].map(() => new Uint16Array(4).fill(floatToHalf(n))) as unknown as TileArrays['normals']
});

describe('TileEase', () => {
  it('goes from the old tile to the new one in small steps, through zero too', () => {
    const to = tile(20, 0.5), e = new TileEase(tile(10, -0.5), to, 1000);
    let h = 10, n = -0.5, last: TileArrays | null = null;
    for (let ms = 1000; !e.done && ms < 9000; ms += 16) {
      const a = e.at(ms);
      if (!a) continue;
      const g = halfToFloat(a.normals[1]![2]!);
      expect(a.height[3]! - h).toBeGreaterThanOrEqual(0); expect(a.height[3]! - h).toBeLessThan(0.6);
      expect(g).toBeGreaterThanOrEqual(n);
      h = a.height[3]!; n = g; last = a;
    }
    expect(last).toBe(to);
  });
});
