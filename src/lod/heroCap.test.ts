import { describe, expect, it } from 'vitest';
import { HERO_CAP, heroL0Band, rankHeroes } from './heroCap';
import { BUDGET_SCALE_V1 } from './budgetScale';

describe('OAK4-D hero cap', () => {
  it('elects the top HERO_CAP by projected size, ties by id', () => {
    const cs = [
      { id: 0, projected: 0.2 }, { id: 1, projected: 0.9 },
      { id: 2, projected: 0.9 }, { id: 3, projected: 0.4 },
    ];
    expect(HERO_CAP).toBe(2);
    expect([...rankHeroes(cs)].sort()).toEqual([1, 2]); // 0.9 tie -> smaller id first
    expect([...rankHeroes(cs, 1)]).toEqual([1]);
    expect(rankHeroes([], 2).size).toBe(0);
    expect(rankHeroes(cs, 0).size).toBe(0);
  });

  it('moves the L0 band edge continuously and within bounds', () => {
    expect(heroL0Band(false, 1)).toBeCloseTo(BUDGET_SCALE_V1.shrink);
    expect(heroL0Band(true, 1)).toBe(1); // grow is capped at 1
    let s = 1;
    for (let i = 0; i < 200; i++) s = heroL0Band(false, s);
    expect(s).toBeCloseTo(BUDGET_SCALE_V1.min, 5); // floors at min
    for (let i = 0; i < 200; i++) s = heroL0Band(true, s);
    expect(s).toBeCloseTo(1, 5); // recovers to full reach
    expect(heroL0Band(false, NaN)).toBeCloseTo(BUDGET_SCALE_V1.shrink);
  });
});
