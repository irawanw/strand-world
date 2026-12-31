import { describe, expect, it } from 'vitest';
import { GROUND_SOIL_V1 } from '../config/ground/groundSurface';
import { soilAt, soilDipCpu, soilGrassShare } from './groundSoil';

const share = (moist: number): number => {
  let s = 0;
  for (let i = 0; i < 4000; i++) s += soilAt(((i * 0.754877666) % 1) * 4000, ((i * 0.569840291) % 1) * 4000, moist);
  return s / 4000;
};

describe('groundSoil', () => {
  it('opens dry ground more than wet ground, and never everything', () => {
    const dry = share(0.1), mid = share(0.35), wet = share(0.8);
    expect(dry).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(wet);
    expect(dry).toBeLessThan(0.75);
    expect(wet).toBeLessThan(0.2);
  });
  it('keeps the tuft share on full soil and every blade on full turf', () => {
    for (let i = 0; i < 500; i++) {
      const g = soilGrassShare(i * 7.3, i * -3.1, 0.3, 5);
      expect(g).toBeGreaterThanOrEqual(GROUND_SOIL_V1.tuftShare - 1e-9);
      expect(g).toBeLessThanOrEqual(1);
    }
  });
  it('keeps hollows and rims small enough to walk over', () => {
    const c = GROUND_SOIL_V1.crater;
    for (let i = 0; i < 5000; i++) {
      const d = soilDipCpu(i * 5.7, i * 2.9);
      expect(d).toBeLessThanOrEqual(c.rim * c.radiusM[1]);
      expect(d).toBeGreaterThanOrEqual(-GROUND_SOIL_V1.dipM - c.depth * c.radiusM[1]);
    }
  });
});
