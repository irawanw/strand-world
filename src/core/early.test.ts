import { describe, expect, it } from 'vitest';
import { startEarly, takeEarly } from './early';

describe('early', () => {
  it('hands a begun load out once, then loads anew', async () => {
    let loads = 0;
    const load = (): Promise<number> => Promise.resolve(++loads);
    startEarly('a', load);
    expect(await takeEarly('a', load)).toBe(1);
    expect(await takeEarly('a', load)).toBe(2);
  });
  it('fails for the taker', async () => {
    startEarly('b', () => Promise.reject(new Error('gone')));
    await expect(takeEarly('b', () => Promise.resolve(1))).rejects.toThrow('gone');
  });
});
