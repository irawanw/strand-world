/* governorLever.test.ts - Step H: the governor→band lever is safe, bounded, continuous. */
import { describe, it, expect } from 'vitest';
import { leverScale, scaleBand, cheapTier, MIN_LEVER, CHEAP_ENTER, CHEAP_LEAVE } from './governorLever';

describe('leverScale', () => {
  it('is the identity at 1 and clamps below/above', () => {
    expect(leverScale(1)).toBe(1);
    expect(leverScale(0.6)).toBe(0.6);
    expect(leverScale(0)).toBe(MIN_LEVER);
    expect(leverScale(-3)).toBe(MIN_LEVER);
    expect(leverScale(2)).toBe(1);
  });
  it('never propagates a NaN', () => {
    expect(leverScale(NaN)).toBe(1);
    expect(leverScale(Infinity)).toBe(1);
  });
});

describe('scaleBand', () => {
  it('keeps the band ordered and scales both edges together', () => {
    expect(scaleBand(10, 14, 1)).toEqual([10, 14]);
    const [a, b] = scaleBand(10, 14, 0.5);
    expect(a).toBe(5); expect(b).toBe(7);
    expect(a!).toBeLessThan(b!);
  });
  it('moves inward monotonically as the budget tightens', () => {
    let prev = Infinity;
    for (const s of [1, 0.9, 0.75, 0.6, 0.4, 0.25, 0.1]) {
      const end = scaleBand(10, 14, s)[1]!;
      expect(end).toBeLessThanOrEqual(prev);
      prev = end;
    }
  });
});

describe('cheapTier', () => {
  it('enters below CHEAP_ENTER and leaves only above CHEAP_LEAVE (hysteresis)', () => {
    expect(cheapTier(false, 1)).toBe(false);
    expect(cheapTier(false, CHEAP_ENTER - 0.01)).toBe(true);
    expect(cheapTier(true, 0.95)).toBe(true);  // between the two thresholds: stay cheap
    expect(cheapTier(true, CHEAP_LEAVE + 0.01)).toBe(false);
  });
  it('does not flip at a scale sitting on the enter threshold', () => {
    expect(cheapTier(false, CHEAP_ENTER)).toBe(false);
    expect(cheapTier(true, CHEAP_ENTER)).toBe(true);
  });
});
