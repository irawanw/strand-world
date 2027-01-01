/* startSpot.test.ts - where a player lands at a picked point. */
import { describe, expect, it } from 'vitest';
import { findStart } from './startSpot';

describe('findStart', () => {
  it('lands at the picked point on a high plateau, not in the nearest valley', () => {
    const plateau = (x: number): number => (x < 4000 ? 2100 : Math.max(900, 2100 - (x - 4000)));
    const s = findStart(plateau)!;
    expect(Math.hypot(s.x, s.z)).toBe(0);
  });
  it('comes down from a peak to gentle ground at its foot', () => {
    const peak = (x: number, z: number): number => Math.max(300, 3000 - Math.hypot(x, z) * 1.2);
    const s = findStart(peak)!;
    expect(peak(s.x, s.z)).toBeLessThan(600);
  });
  it('finds no land in the open sea', () => expect(findStart(() => -50)).toBeNull());
});
