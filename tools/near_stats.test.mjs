/* near_stats.test.mjs - the metric math pinned on two synthetic
 * images - a full green sward band and a bare dirt band - exactly what
 * docs/G4_NEAR_GROUND.md A1 demands. The gate against the real reference 01
 * is a shot-time check (`node tools/near_stats.mjs reference/...`), not a
 * unit test, because the reference JPGs are local-only. */
import { describe, expect, it } from 'vitest';
import { DARK_LUMA, nearStats, syntheticFrames } from './near_stats.mjs';

describe('near_stats (G4-A1)', () => {
  it('green synthetic: full foliage cover, GR 2, no bare tiles', () => {
    const f = syntheticFrames()[0];
    const s = nearStats(f.rgb, f.width, f.height);
    expect(s.FOL).toBe(1);
    expect(s.GR).toBeCloseTo(2, 9);
    expect(s.BARE).toBe(0);
    // sky rows must NOT leak in: luma is the ground colour's luma only
    expect(s.LUMA).toBeCloseTo(0.2126 * 40 + 0.7152 * 80 + 0.0722 * 20, 6);
  });

  it('bare synthetic: zero foliage, GR < 1, every tile bare, not dark', () => {
    const f = syntheticFrames()[1];
    const s = nearStats(f.rgb, f.width, f.height);
    expect(s.FOL).toBe(0);
    expect(s.GR).toBeCloseTo(80 / 90, 9);
    expect(s.BARE).toBe(1);
    const luma = 0.2126 * 90 + 0.7152 * 80 + 0.0722 * 60;
    expect(luma).toBeGreaterThanOrEqual(DARK_LUMA); // the tile really is ground, not shadow
  });

  it('the band is the BOTTOM third only', () => {
    const f = syntheticFrames()[0];
    const flipped = f.rgb.slice();
    // paint the top two thirds bright magenta (non-foliage, bright): the
    // stats must not move at all.
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < f.width; x++) {
        const p = (y * f.width + x) * 3;
        flipped[p] = 255;
        flipped[p + 1] = 0;
        flipped[p + 2] = 255;
      }
    const a = nearStats(f.rgb, f.width, f.height);
    const b = nearStats(flipped, f.width, f.height);
    expect(b.FOL).toBe(a.FOL);
    expect(b.GR).toBeCloseTo(a.GR, 9);
    expect(b.LUMA).toBeCloseTo(a.LUMA, 6);
    expect(b.BARE).toBe(a.BARE);
  });
});
