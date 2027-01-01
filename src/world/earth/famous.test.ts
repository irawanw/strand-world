/* famous.test.ts - a place's scene reaches visitors who did not come by its name. */
import { describe, expect, it } from 'vitest';
import { famousNear } from './famous';
import { geoAt } from './place';

const BROMO = { lat: -7.9425, lon: 112.953 };
describe('famousNear', () => {
  it('puts the place where it lies, seen from a point beside it', () => {
    const hill = famousNear(geoAt(BROMO, 276, 3551))!;
    expect(hill.name).toContain('Bromo');
    expect(hill.x).toBeCloseTo(-276, -1);
    expect(hill.z / -3551).toBeCloseTo(1, 2);
    expect(Math.hypot(famousNear(BROMO)!.x, famousNear(BROMO)!.z)).toBeLessThan(0.01);
  });
  it('leaves the rest of the world alone', () => {
    expect(famousNear({ lat: -8.65, lon: 115.2 })).toBeNull();
    expect(famousNear({ lat: 56.6662, lon: -5.1929 })).toBeNull();
  });
});
