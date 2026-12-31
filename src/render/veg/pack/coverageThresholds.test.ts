import { describe, it, expect } from 'vitest';
import { coverageThresholds } from './coverageThresholds';

const atlas = (w: number, h: number, alpha: (x: number, y: number) => number): Uint8Array => {
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[(y * w + x) * 4 + 3] = alpha(x, y);
  return px;
};

describe('coverageThresholds (Castano)', () => {
  it('a solid block keeps the reference cut', () => {
    const t = coverageThresholds(atlas(8, 8, (x) => (x < 4 ? 255 : 0)), 8, 8, 0.5, 3);
    expect(t[0]).toBe(0.5);
    expect(t[1]).toBeCloseTo(0.5, 1);
  });
  it('sparse dots (leaf gaps) lower the deep-mip cut so coverage does not vanish', () => {
    // one opaque texel in every 2x2: 25 % coverage at mip 0, mip 1 averages to 0.25 everywhere
    const t = coverageThresholds(atlas(16, 16, (x, y) => (x % 2 === 0 && y % 2 === 0 ? 255 : 0)), 16, 16, 0.5, 2);
    expect(t[1]).toBeLessThan(0.25);
  });
});
