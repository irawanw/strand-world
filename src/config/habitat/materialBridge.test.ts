/* materialBridge.test.ts - pins the HARD rule R-F2 (planner 07:16) wrote in blood:
 * the ground look table is the shipped MATERIALS_V1 OBJECT ITSELF in BOTH lab
 * states. The dirt row paints every drainage line on the map, so a tint swapped
 * onto it while the lab is open paints the whole field, not the worn strip - that
 * is how the lab grew orange soil blotches. The trail's tint is a SHADER term.
 * Inputs: config/habitatLab.ts (armed here and restored closed) + MATERIALS_V1.
 * Outputs: none. Invariants: identity armed and unarmed, and the dirt row's tint
 * is the shipped one even with meadowSlope armed. */
import { describe, expect, it } from 'vitest';
import { MATERIALS_V1 } from '../materials';
import { HABITAT_ASSETS_V1 } from './assets';
import { armHabitatLab } from '../habitatLab';
import { habitatMaterialTable } from './materialBridge';

const dirtRow = MATERIALS_V1.findIndex((m) => m.id === HABITAT_ASSETS_V1.trailDirt.model);

describe('habitatMaterialTable', () => {
  it('is the shipped table itself while the lab is closed', () => {
    armHabitatLab(false);
    expect(habitatMaterialTable()).toBe(MATERIALS_V1);
  });

  it('stays the shipped table even while the lab is open', () => {
    armHabitatLab(true, 'meadowSlope');
    expect(dirtRow).toBeGreaterThanOrEqual(0);
    expect(habitatMaterialTable()).toBe(MATERIALS_V1);
    expect(MATERIALS_V1[dirtRow]?.tint).toBeDefined();
    armHabitatLab(false);
    expect(habitatMaterialTable()).toBe(MATERIALS_V1);
  });
});
