import { describe, expect, it } from 'vitest';
import { arrivalOf, worldOpen } from './arrivalTsl';

describe('arrival', () => {
  it('lets what was there stay, grows what comes later, and leaves distance tiers alone', () => {
    const early = {};
    expect(arrivalOf(early, 0)).toBe(1);
    worldOpen();
    expect(arrivalOf(early, 10)).toBe(1);
    const late = {}, sizes = [0, 200, 800, 1600].map((t) => arrivalOf(late, 1000 + t));
    expect(sizes[0]).toBeLessThan(0.01);
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeGreaterThan(sizes[i - 1]!);
    expect(sizes[3]).toBe(1);
    const soon = { count: 0 }, tier = { count: 0 };
    arrivalOf(soon, 0); arrivalOf(tier, 0);
    soon.count = tier.count = 5;
    expect(arrivalOf(soon, 3000)).toBeLessThan(0.01);
    expect(arrivalOf(tier, 60_000)).toBe(1);
  });
});
