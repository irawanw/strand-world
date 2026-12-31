/* macroJob.test.ts - the progress contract the loading screen depends on
 * (P2.1b): the worker forwards every callback it gets, so the overlay must see
 * monotone row bands that end exactly at the last row, and the field it returns
 * must be the same bytes for the same seed (the IndexedDB cache in P2.3 keys on
 * that). */
import { describe, expect, it } from 'vitest';
import { MACRO_N } from '../world/macro/macroMap';
import { runMacroJob, type MacroProgress } from './macroJob';

describe('macro job', () => {
  it('reports monotone row progress that ends on the last row', () => {
    const seen: MacroProgress[] = [];
    const field = runMacroJob({ seed: 7, n: 128 }, (p) => seen.push(p));
    expect(field.heights.length).toBe(128 * 128);
    expect(seen.length).toBeGreaterThan(1);
    let prev = 0;
    for (const p of seen) {
      expect(p.n).toBe(128);
      expect(p.rowsDone).toBeGreaterThan(prev);
      prev = p.rowsDone;
    }
    expect(prev).toBe(128);
  });

  // Three full 1024^2 bakes: with the PT2 terrace (four extra macroTerm calls
  // on shaped ground, ~2.7x the unshaped bake) this needs tens of seconds, not
  // the 5 s default.
  it('defaults to the full 1024 grid and is byte-stable per seed', () => {
    const a = runMacroJob({ seed: 7 }, () => {});
    const b = runMacroJob({ seed: 7 }, () => {});
    expect(a.heights.length).toBe(MACRO_N * MACRO_N);
    expect(a.heights).toEqual(b.heights);
    const other = runMacroJob({ seed: 8 }, () => {});
    expect(a.heights).not.toEqual(other.heights);
  }, 90_000);
});
