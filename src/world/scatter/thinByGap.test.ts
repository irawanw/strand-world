import { describe, expect, it } from 'vitest';
import { thinByGap } from './groundSites';

describe('thinByGap', () => {
  it('keeps the earlier plant, drops the close one, and leaves no pair under the gap', () => {
    const rec = new Float32Array(400 * 6);
    for (let i = 0; i < 400; i++) { rec[i * 6] = (i * 7.37) % 40; rec[i * 6 + 2] = (i * 3.91) % 40; rec[i * 6 + 4] = i; }
    const out = thinByGap(rec, 3);
    expect(out[4]).toBe(0);
    expect(out.length).toBeGreaterThan(6 * 20);
    for (let a = 0; a < out.length; a += 6) for (let b = a + 6; b < out.length; b += 6) {
      expect(Math.hypot(out[a]! - out[b]!, out[a + 2]! - out[b + 2]!)).toBeGreaterThanOrEqual(3);
    }
  });
});
