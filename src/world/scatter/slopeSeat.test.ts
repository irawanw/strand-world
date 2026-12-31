import { describe, it, expect } from 'vitest';
import { woodBaseRadius, seatOnSlope } from './slopeSeat';

describe('slopeSeat (K4)', () => {
  it('base radius = widest reach of the lowest wood band', () => {
    // flare ring r 2 at y 0, trunk r 1 at y 5, top at y 50
    const pos = [2, 0, 0, 0, 0, -2, 1, 5, 0, 0, 50, 0];
    expect(woodBaseRadius(pos)).toBeCloseTo(2);
  });
  it('lowers a site on a slope by slope x radius, keeps flat ground', () => {
    const rec = Float32Array.from([0, 0, 0, 0, 1, 0, 100, 5, 0, 0, 1, 0]);
    seatOnSlope(rec, 6, () => 2, (x) => (x >= 50 ? 5 : 0.5 * x));
    expect(rec[1]).toBeCloseTo(-1); // 0.5 slope x 2 m
    expect(rec[7]).toBeCloseTo(5);
  });
});
