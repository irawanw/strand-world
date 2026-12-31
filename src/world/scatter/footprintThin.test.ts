import { describe, it, expect } from 'vitest';
import { footprintKeep } from './footprintThin';

// stride 3 records: x at +0, z at +2 (all 0: the sites stand on one line).
const rec = (xs: number[]): Float32Array => {
  const r = new Float32Array(xs.length * 3);
  xs.forEach((x, i) => { r[i * 3] = x; });
  return r;
};

describe('footprintKeep (K3)', () => {
  const base = { stride: 3, crownR: [5, 10], rGrid: 5, step: 5, priority: (i: number) => i / 10 };
  it('leaves a grid of primary crowns untouched', () => {
    const keep = footprintKeep({ ...base, records: rec([0, 3, 6, 9]), layer: new Uint8Array(4) });
    expect([...keep]).toEqual([1, 1, 1, 1]);
  });
  it('a wide crown drops the narrow neighbours inside its spacing', () => {
    // wide (r 10) at 0: need vs r 5 = 5 * 15 / 10 = 7.5 m
    const keep = footprintKeep({ ...base, records: rec([0, 5, 7, 8]), layer: Uint8Array.from([1, 0, 0, 0]) });
    expect([...keep]).toEqual([1, 0, 0, 1]);
  });
  it('two wide crowns: the lower priority value wins, the other is dropped', () => {
    const keep = footprintKeep({ ...base, records: rec([0, 9]), layer: Uint8Array.from([1, 1]) });
    expect([...keep]).toEqual([1, 0]);
  });
  it('is unchanged by a site added far away', () => {
    const a = footprintKeep({ ...base, records: rec([0, 5, 30]), layer: Uint8Array.from([1, 0, 0]) });
    const b = footprintKeep({ ...base, records: rec([0, 5, 30, 500]), layer: Uint8Array.from([1, 0, 0, 1]) });
    expect([...b.subarray(0, 3)]).toEqual([...a]);
  });
});
