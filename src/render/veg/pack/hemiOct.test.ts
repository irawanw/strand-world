/* hemiOct.test.ts — R4 probe (a): the frame cell <-> direction map must round-trip.
 * Two conventions are checked: VERTICES (frameDir = decode(g/(N-1)), encode -> g/(N-1))
 * and CELL CENTRES (frameDir = decode((g+0.5)/N), encode -> (g+0.5)/N). The runtime pick
 * must use the SAME one as the bake, or max-weight cell is an offset frame. */
import { describe, expect, it } from 'vitest';
import { frameDir, hemiOctDecode, hemiOctEncode } from './hemiOct';

describe('hemi-oct frame round trip', () => {
  it('vertex convention: encode(frameDir(g)) === g/(N-1)', () => {
    const N = 8;
    for (let gx = 0; gx < N; gx++) for (let gy = 0; gy < N; gy++) {
      const e = hemiOctEncode(hemiOctDecode(gx / (N - 1), gy / (N - 1)));
      expect(e[0]).toBeCloseTo(gx / (N - 1), 5);
      expect(e[1]).toBeCloseTo(gy / (N - 1), 5);
    }
  });
  it('frameDir uses the SAME vertex convention as the runtime pick (encode -> g/(N-1))', () => {
    const N = 8;
    for (let gx = 0; gx < N; gx++) for (let gy = 0; gy < N; gy++) {
      const e = hemiOctEncode(frameDir(gx, gy, N));
      expect(e[0]).toBeCloseTo(gx / (N - 1), 5);
      expect(e[1]).toBeCloseTo(gy / (N - 1), 5);
    }
  });
});
