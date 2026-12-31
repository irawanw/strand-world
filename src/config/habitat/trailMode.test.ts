/* trailMode.test.ts - the contract of `?trail=<name>` (planner 01:08): the worn path
 * without the habitat lab. The lab costs a measured 5.6 fps at c1 and repaints ground
 * and flora it was never asked about, so this mode may arm exactly ONE thing.
 * Invariants proved here: the path is armed while the LAB stays closed (so every plot
 * gate answers what it answers on the shipped page), an unknown name arms nothing, and
 * an open lab keeps its own composition - the old lab URL is untouched. */
import { describe, expect, it, beforeEach } from 'vitest';
import { HABITAT_COMPOSITIONS } from './compositions';
import { activeTrailComposition, armTrailMode, trailModeName } from './trailMode';
import {
  armHabitatLab,
  habitatLabComposition,
  habitatLabOn,
  habitatLabTrail,
  habitatPlotWeight,
  habitatTrailGrassMul,
  habitatTrailRows
} from '../habitatLab';
import { habitatTrailArmed } from './materialBridge';

/** c1: the cam the planner reviews, standing on the worn strip. */
const C1_X = -1813.72;
const C1_Z = -4050.18;

describe('trail-only mode (docs/P3_LIVE_PATH.md P3e)', () => {
  beforeEach(() => {
    armTrailMode(null);
    armHabitatLab(false);
  });

  it('arms the path and leaves the lab closed', () => {
    armTrailMode('liveTrail');
    expect(trailModeName()).toBe('liveTrail');
    expect(habitatLabOn()).toBe(false);
    // the lab's own answer is still "closed": nothing places or scores plants here
    expect(habitatLabComposition()).toBeNull();
    // ...and with it every plot gate: weight 1 everywhere means no hide, no cull
    expect(habitatPlotWeight(C1_X, C1_Z)).toBe(1);
    expect(habitatTrailArmed()).toBe(true);
    expect(habitatLabTrail()).not.toBeNull();
  });

  it('the path answers on the ground: the sward is killed in the walked core', () => {
    armTrailMode('liveTrail');
    expect(habitatTrailRows()).not.toBeNull();
    expect(habitatTrailGrassMul(C1_X, C1_Z)).toBeLessThan(1);
  });

  it('an unknown name arms nothing, so a typo cannot open an empty path', () => {
    armTrailMode('no_such_composition');
    expect(trailModeName()).toBeNull();
    expect(habitatTrailArmed()).toBe(false);
    expect(habitatLabTrail()).toBeNull();
  });

  it('an open lab keeps its own composition', () => {
    armTrailMode('liveTrail');
    armHabitatLab(true, 'meadowSlope');
    expect(activeTrailComposition(habitatLabComposition())).toBe(HABITAT_COMPOSITIONS['meadowSlope']);
  });

  it('nothing is armed by default, which is the shipped page', () => {
    expect(trailModeName()).toBeNull();
    expect(habitatTrailArmed()).toBe(false);
    expect(habitatTrailGrassMul(C1_X, C1_Z)).toBe(1);
  });
});
