/* flightPath.test.ts - the flight: starts low over the old place, ends low over the new one, never jumps. */
import { describe, expect, it } from 'vitest';
import { flightAt, LOW_H, newFlight } from './flightPath';

const A = { lon: -5.19, lat: 56.67 }, B = { lon: 112.95, lat: -7.94 };
describe('flightPath', () => {
  it('goes from one place to the other through space', () => {
    const f = newFlight(A, B), a = flightAt(f, 0, null), z = flightAt(f, 60, 20);
    expect([a.lon, a.lat, a.h]).toEqual([expect.closeTo(A.lon, 4), expect.closeTo(A.lat, 4), expect.closeTo(LOW_H, 6)]);
    expect([z.lon, z.lat, z.h, z.done]).toEqual([B.lon, B.lat, expect.closeTo(LOW_H, 6), true]);
    expect(Math.max(...Array.from({ length: 80 }, (_, i) => flightAt(f, i / 10, null).h))).toBeGreaterThan(1);
  });
  it('waits above the place, still sinking, until it stands', () => {
    const f = newFlight(A, B), a = flightAt(f, 10, null), b = flightAt(f, 25, null);
    expect(b.h).toBeLessThan(a.h);
    expect(b.h).toBeGreaterThan(10 * LOW_H);
    expect(b.done).toBe(false);
  });
  it('moves without a jump, whenever the place is ready', () => {
    for (const ready of [1, 7, 12.34]) for (const to of [B, { lon: 174.81, lat: -56.67 }, A]) {
      const f = newFlight(A, to);
      let p = flightAt(f, 0, ready);
      for (let t = 1 / 60; t < 16; t += 1 / 60) {
        const q = flightAt(f, t, ready);
        expect(Math.abs(Math.log(q.h / p.h))).toBeLessThan(0.14);
        expect(Math.abs(q.lat - p.lat)).toBeLessThan(4);
        p = q;
      }
      expect(p.done).toBe(true);
    }
  });
});
