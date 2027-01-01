import { describe, expect, it } from 'vitest';
import type { DemSource } from '../world/dem/demMap';
import { RoughTiles } from './siteWorker';

describe('plants made on coarse ground', () => {
  const old = { cx: 0, cz: 0 }, now = { cx: 8000, cz: 0 };
  const ground = (): { dem: DemSource; slide: () => void } => {
    const sinks: Array<() => void> = [], map = { at: old };
    return { dem: { map, onSlide: (f: () => void) => { sinks.push(f); } } as unknown as DemSource,
      slide: () => { map.at = now; for (const f of sinks) f(); } };
  };
  it('are wanted again once the fine window reaches them, until made on it', () => {
    let plans = 0;
    const g = ground(), r = new RoughTiles(g.dem, 256, () => { plans++; });
    r.landed('0:0', old);
    r.landed('35:0', old); // x = 8960: outside the first fine window
    expect([r.wants('0:0'), r.wants('35:0'), plans]).toEqual([false, false, 0]);
    g.slide();
    expect([r.wants('0:0'), r.wants('35:0'), plans]).toEqual([false, true, 1]);
    r.landed('35:0', old); // made before the worker had read the new window
    expect([r.wants('35:0'), plans]).toEqual([true, 2]);
    r.landed('35:0', now);
    expect(r.wants('35:0')).toBe(false);
  });
});
