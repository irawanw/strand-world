/* macroSelect.test.ts - step G: projected-size macro set scales with zoom and screen. */
import { describe, it, expect } from 'vitest';
import { projectedPx, selectMacroLeaves, type MacroLeaf } from './macroSelect';

const leaves: MacroLeaf[] = [
  { p: [0, 0, 0], size: 0.15 },
  { p: [0, 0, 1], size: 0.15 },
  { p: [0, 0, 5], size: 0.15 },
  { p: [0, 0, -0.9], size: 0.05 }
];

describe('projectedPx', () => {
  it('halves when the distance doubles and grows when the fov narrows', () => {
    const a = projectedPx(0.15, 2, 35, 900);
    expect(projectedPx(0.15, 4, 35, 900)).toBeCloseTo(a / 2);
    expect(projectedPx(0.15, 2, 15, 900)).toBeGreaterThan(a);
  });
});

describe('selectMacroLeaves', () => {
  it('keeps only leaves above the pixel threshold, nearest first', () => {
    const sel = selectMacroLeaves(leaves, [0, 0, -1], 35, 900, 1, 100, 10);
    expect(sel).toContain(0);
    expect(sel).toContain(3); // small but very close
    expect(sel).not.toContain(2); // 5 m away
    expect(sel.indexOf(3)).toBeLessThan(sel.indexOf(0));
  });

  it('a narrower zoom adds leaves that were below threshold', () => {
    const wide = selectMacroLeaves(leaves, [0, 0, -1], 70, 900, 1, 100, 10);
    const zoom = selectMacroLeaves(leaves, [0, 0, -1], 15, 900, 1, 100, 10);
    expect(zoom.length).toBeGreaterThanOrEqual(wide.length);
  });

  it('honours the cap and is deterministic', () => {
    const a = selectMacroLeaves(leaves, [0, 0, -1], 15, 900, 1, 100, 2);
    expect(a.length).toBe(2);
    expect(a).toEqual(selectMacroLeaves(leaves, [0, 0, -1], 15, 900, 1, 100, 2));
  });
});
