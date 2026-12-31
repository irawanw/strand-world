/* habitatLab.test.ts - the lab's URL contract (see `labQueryFrom`).
 * Inputs: search strings only; nothing here touches `window`, so the module's own
 * boot-time parse stays inert under vitest.
 * Outputs: n/a.
 * Invariants: `comp` beats `plot`; a missing or empty name is ABSENT, not ''.
 * How to change safely: the shot tools pass `&habitatLab=1&comp=<plot>` - if a
 * key here changes, every review URL and `tools/golden.mjs --query` changes with
 * it, so update the tools in the same commit. */
import { describe, expect, it } from 'vitest';
import { armHabitatLab, habitatLabPlotName } from './habitatLab';
import { labQueryFrom, labSeedFrom } from './habitatLabQuery';

describe('the habitat lab URL contract', () => {
  it('arms by the composition name the review URLs use', () => {
    expect(labQueryFrom('?habitatLab=1&comp=meadowSlope')).toEqual({ on: true, name: 'meadowSlope' });
  });

  it('still reads the GUI preset key, and comp wins when both are present', () => {
    expect(labQueryFrom('?habitatLab=1&plot=other')).toEqual({ on: true, name: 'other' });
    expect(labQueryFrom('?habitatLab=1&plot=other&comp=meadowSlope')).toEqual({
      on: true,
      name: 'meadowSlope'
    });
  });

  it('omits the name rather than carrying an empty one, and is off without the flag', () => {
    expect(labQueryFrom('habitatLab=1')).toEqual({ on: true });
    expect(labQueryFrom('?habitatLab=1&comp=')).toEqual({ on: true });
    expect(labQueryFrom('')).toEqual({ on: false });
  });

  it('keeps the default plot when a URL names one the table does not have', () => {
    const before = habitatLabPlotName();
    armHabitatLab(true, 'no_such_plot');
    expect(habitatLabPlotName()).toBe(before);
    armHabitatLab(false);
  });
});

describe('the lab seed arm reads absent as absent (planner 15:39 lesson)', () => {
  it('a present seed is the seed, an absent or broken one is the caller default', () => {
    expect(labSeedFrom('?seed=7', 1234)).toBe(7);
    expect(labSeedFrom('?seed=0', 1234)).toBe(0); // an explicit 0 is still a 0
    expect(labSeedFrom('', 1234)).toBe(1234); // the old `Number(null)` read this as 0
    expect(labSeedFrom('?seed=', 1234)).toBe(1234);
    expect(labSeedFrom('?x=1', 1234)).toBe(1234);
    expect(labSeedFrom('?seed=abc', 1234)).toBe(1234);
  });
});
