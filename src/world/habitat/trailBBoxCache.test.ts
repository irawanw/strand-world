/** trailBBoxCache.test.ts - the cached path box never loses a point a reader would
 * answer for, and it does not answer for the world outside it (docs/G13_HABITAT.md 4 H2).
 * Why this is tested separately: the box is the one place that can erase the strip from
 * the CPU twin while every shader still draws it, which is the failure P3f caught on the
 * GPU side (strip check 0.973 against a floor of 0.755) with a reach that was too tight. */
import { describe, expect, it } from 'vitest';
import { trailBBoxHit } from './trailBBoxCache';
import { trailReachM, type TrailShape } from './trail';

/** A straight path along +x from the origin, 20 m long, with a worn margin. */
const STRAIGHT: TrailShape = {
  points: [0, 0, 20, 0],
  widthMinM: 1,
  widthMaxM: 1,
  wobbleM: 0,
  edgeM: 1,
  seed: 7,
};

describe('trailBBoxCache', () => {
  it('answers inside for every point of the path itself', () => {
    for (let i = 0; i < STRAIGHT.points.length; i += 2) {
      expect(trailBBoxHit(STRAIGHT, STRAIGHT.points[i]!, STRAIGHT.points[i + 1]!)).toBe(true);
    }
    // the margin, and the wobble the reach already pays for, stay inside
    expect(trailBBoxHit(STRAIGHT, 10, STRAIGHT.edgeM)).toBe(true);
  });

  it('answers outside once the point is past the reach of any reader', () => {
    const reach = trailReachM(STRAIGHT);
    expect(trailBBoxHit(STRAIGHT, 10, reach + 1)).toBe(false);
    expect(trailBBoxHit(STRAIGHT, -reach - 1, 0)).toBe(false);
  });

  it('rebuilds the box when the shape is another shape', () => {
    const far: TrailShape = { ...STRAIGHT, points: [1000, 1000, 1020, 1000] };
    expect(trailBBoxHit(far, 1010, 1000)).toBe(true);
    expect(trailBBoxHit(far, 10, 0)).toBe(false);
    // and back again: the cache is keyed on identity, not on the last query
    expect(trailBBoxHit(STRAIGHT, 10, 0)).toBe(true);
    expect(trailBBoxHit(STRAIGHT, 10, 0)).toBe(true);
  });
});
