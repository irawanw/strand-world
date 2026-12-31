/* reach.test.ts - the sea-pass reach cut (PF1b). The property that matters is one-sided:
 * the cut may keep a few records outside the radius (they cost a little), it must NEVER
 * drop one inside it (that is a hole in the mirror, invisible at the pass's own 0.35
 * resolution so no shot would catch it). The rest pins that it cuts at all, since a
 * function that always returned `n` would also satisfy safety while billing the frame the
 * 12 ms the pass is not supposed to pay. */
import { describe, expect, it } from 'vitest';
import { reachPrefix } from './reach';

const d = (...v: number[]): Float32Array => Float32Array.from(v);

describe('reachPrefix', () => {
  it('keeps a nearest-first pack down to the last record inside the radius', () => {
    // Pack order is ring order, so this is the shape it has every frame: a run of near
    // records and then the far tail. The cut must drop that tail.
    const dist = d(4, 9, 25, 100, 400, 900);
    expect(reachPrefix(dist, dist.length, 100)).toBe(4);
    expect(reachPrefix(dist, dist.length, 900)).toBe(6);
  });

  it('returns 0 when nothing is in reach, so the pass draws no instances at all', () => {
    const dist = d(100, 200, 300);
    expect(reachPrefix(dist, dist.length, 50)).toBe(0);
  });

  it('counts a record exactly on the boundary as inside', () => {
    // The comparison is `<=`, because the radius is the value the caller means literally
    // (150 m of reach) and dropping the one palm at exactly 150 m would be a seam.
    const dist = d(100, 225, 400);
    expect(reachPrefix(dist, dist.length, 225)).toBe(2);
  });

  it('never drops an in-reach record when the pack order is not monotone', () => {
    // A ring's perimeter spreads in distance (a corner is 1.42x its edge midpoint), so the
    // sequence dips and rises. The prefix ends after the LAST in-reach record, which keeps
    // the two far ones that sit before it - over-drawing, never under-drawing.
    const dist = d(4, 400, 9, 900, 16);
    expect(reachPrefix(dist, dist.length, 25)).toBe(5);
  });

  it('ignores records past `n`, which is the count packed this frame', () => {
    // The bucket buffer is grown 1.25x, so the tail holds the PREVIOUS frame's distances;
    // reading them would keep stale instances of a country the camera has left.
    const dist = d(4, 9, 1e6, 1e6);
    expect(reachPrefix(dist, 2, 25)).toBe(2);
    expect(reachPrefix(dist, 0, 25)).toBe(0);
  });
});
