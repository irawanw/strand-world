/* grassBridge.test.ts - the composition's grass structure reaches the tuning
 * without ever touching the live one (docs/G13_HABITAT.md 4 H3, 3b). */
import { describe, expect, it } from 'vitest';
import { GRASS_V1 } from '../grass';
import { habitatGrass } from '../habitatLab';
import { MEADOW_SLOPE_V1 } from './compositions/meadowSlope';
import { grassTuningWith, tuftCellM } from './grassBridge';

const NEUTRAL = {
  grassSlot: 'swardGrass',
  tuftMinM: GRASS_V1.grass.clumpCellM,
  tuftMaxM: GRASS_V1.grass.clumpCellM,
  heightDryFrac: 1,
  heightMoistFrac: 1,
  // the shipped pair, so a "asks for nothing" structure must be a no-op
  dryTipFrac: GRASS_V1.dryTip[0],
  tonePatchM: 0,
  toneStrawFrac: 0
};

describe('the grass bridge', () => {
  it('is a no-op for a structure that asks for nothing', () => {
    const t = grassTuningWith(GRASS_V1, NEUTRAL);
    expect(t).not.toBe(GRASS_V1);
    expect(t).toEqual(GRASS_V1);
    expect(t.moistHeight).toEqual([1, 1]);
    // the dry-tip pair and the tone patch are the shipped values, so the blade
    // shader reproduces its old literal band (0.68..0.82) exactly
    expect(t.dryTip).toEqual(GRASS_V1.dryTip);
    expect(t.tonePatchM).toBe(0);
  });

  it('moves the sward cell and the moisture range, and nothing else', () => {
    const t = grassTuningWith(GRASS_V1, MEADOW_SLOPE_V1.grass, MEADOW_SLOPE_V1.grassOverride);
    const cell = tuftCellM(MEADOW_SLOPE_V1.grass);
    expect(cell).toBeGreaterThan(GRASS_V1.grass.clumpCellM);
    expect(t.grass.clumpCellM).toBeCloseTo(cell, 10);
    expect(t.near.clumpCellM).toBeCloseTo(cell, 10);
    expect(t.moss.clumpCellM).toBe(GRASS_V1.moss.clumpCellM); // moss is not the sward
    // a bigger tuft may not mean bigger bare holes: the empty share shrinks
    expect(t.grass.clumpEmpty).toBeCloseTo(
      (GRASS_V1.grass.clumpEmpty * GRASS_V1.grass.clumpCellM) / cell,
      10
    );
    expect(t.grass.clumpEmpty).toBeLessThan(GRASS_V1.grass.clumpEmpty);
    expect(t.moistHeight[0]).toBeCloseTo(MEADOW_SLOPE_V1.grass.heightDryFrac, 10);
    expect(t.moistHeight[1]).toBeCloseTo(MEADOW_SLOPE_V1.grass.heightMoistFrac, 10);
    expect(t.dryTip[0]).toBeCloseTo(MEADOW_SLOPE_V1.grass.dryTipFrac, 10);
    expect(t.dryTip[1]).toBe(GRASS_V1.dryTip[1]); // the spread is a look, not a habitat number
    expect(t.tonePatchM).toBe(MEADOW_SLOPE_V1.grass.tonePatchM);
    expect(t.turf).toEqual(GRASS_V1.turf);
    expect(t.patchM).toBe(GRASS_V1.patchM); // the patch grid is not a habitat key
    expect(t.strawShare).toEqual(MEADOW_SLOPE_V1.grassOverride.strawShare);
  });

  it('never mutates the live tuning', () => {
    const before = structuredClone(GRASS_V1);
    const t = grassTuningWith(GRASS_V1, MEADOW_SLOPE_V1.grass, MEADOW_SLOPE_V1.grassOverride);
    t.grass.clumpCellM += 1;
    expect(GRASS_V1).toEqual(before);
  });

  it('lets grassOverride name any other look key', () => {
    const t = grassTuningWith(GRASS_V1, NEUTRAL, { forbTuckFrac: 0.5 });
    expect(t.forbTuckFrac).toBe(0.5);
    expect(GRASS_V1.forbTuckFrac).not.toBe(0.5);
  });

  it('hands back the shipped tuning itself while the lab is unarmed', () => {
    // No URL in Node, so the lab cannot be armed here: the identity of the
    // object is what keeps the shipped field byte-identical.
    expect(habitatGrass()).toBe(GRASS_V1);
  });
});
