/* shoreSetback.test.ts - GROUND-V2: pin the one CPU beach predicate. */
import { describe, expect, it } from 'vitest';
import { FOREST_WALK_LAB } from '../config/forestWalkLab';
import { WATER_V1 } from '../config/water';
import { isBeachAt } from './shoreSetback';

const p = {
  seaLevelM: WATER_V1.seaLevelM,
  shoreSetbackDistM: FOREST_WALK_LAB.trees.shoreSetbackDistM,
  beachSampleFootM: WATER_V1.shore.beachSampleFootM
};

describe('shoreSetback (GROUND-V2)', () => {
  it('rejects a bole standing in the water or on the wet foot', () => {
    const flat = (x: number) => (x < -10 ? -1 : 10);
    expect(isBeachAt(-20, 0, flat, p)).toBe(true);
    expect(isBeachAt(-10, 0, flat, p)).toBe(true); // centre at 0.0 < 0.3
  });

  it('rejects a candidate 30 m inland when any circle sample touches the water', () => {
    // Water lies at x <= -10, so x = 18's west sample (18 - 30 = -12) is in the sea.
    const coast = (x: number) => (x <= -10 ? -0.5 : 12);
    expect(isBeachAt(18, 0, coast, p)).toBe(true);
    // 5 m further inland: every sample is on dry land.
    expect(isBeachAt(23, 0, coast, p)).toBe(false);
  });

  it('rejects on a steep cliff only when the circle actually reaches the sea', () => {
    const cliff = (x: number) => (x <= -10 ? -2 : 40);
    expect(isBeachAt(18, 0, cliff, p)).toBe(true);
    expect(isBeachAt(30, 0, cliff, p)).toBe(false);
  });

  it('uses the same radius as the terrain sand width', () => {
    expect(FOREST_WALK_LAB.trees.shoreSetbackDistM).toBe(WATER_V1.shore.sandWidthM);
    expect(WATER_V1.shore.sandWidthFadeM).toBeGreaterThan(0);
  });
});
