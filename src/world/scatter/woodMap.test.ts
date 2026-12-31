/* woodMap.test.ts - the real habitat: the survey decodes, and the height rule plants like the survey. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeWoodMap, pickTree, woodAt, type WoodSample } from './woodMap';
import { FIELD_TREES, WOOD_RULE, WOOD_TYPES } from '../../config/habitat/woodMix';

const bytes = (p: string): ArrayBuffer => { const b = readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const s = (): WoodSample => ({ cover: 0, type: 0 });

describe('woodMap', () => {
  it('decodes the Loch Leven survey: a 1024 grid, known types, birch the commonest native wood', () => {
    const m = decodeWoodMap(bytes('assets/wood/leven.bin'), 16000), n = new Array<number>(WOOD_TYPES.length).fill(0);
    expect(m.n).toBe(1024);
    let top = 0;
    for (const v of m.cells) { top = Math.max(top, v & 15); n[v >> 4]!++; }
    expect(top).toBe(10);
    expect(Math.max(...n.slice(1, 6))).toBe(n[1]);
  });
  it('a point gets the same answer in any order, and a site off the map uses the rule', () => {
    const m = decodeWoodMap(bytes('assets/wood/leven.bin'), 16000);
    const a = { ...woodAt(m, WOOD_RULE, 812, -3010, 40, 7, s()) };
    woodAt(m, WOOD_RULE, -5000, 100, 90, 7, s());
    expect(woodAt(m, WOOD_RULE, 812, -3010, 40, 7, s())).toEqual(a);
    expect(woodAt(m, WOOD_RULE, 90000, 0, 60, 7, s())).toEqual(woodAt(null, WOOD_RULE, 90000, 0, 60, 7, s()));
  });
  it('the height rule covers the surveyed share of land at each height', () => {
    for (const [h, want] of [[25, 0.32], [75, 0.46], [150, 0.28], [250, 0.14], [400, 0.06]] as const) {
      let k = 0, n = 0;
      for (let x = 0; x < 90000; x += 311) for (let z = 0; z < 60000; z += 307) { n++; if (woodAt(null, WOOD_RULE, x, z, h, 7, s()).cover > 0.35) k++; }
      expect(Math.abs(k / n - want)).toBeLessThan(0.06);
    }
    expect(woodAt(null, WOOD_RULE, 10, 10, 700, 7, s()).cover).toBe(0);
  });
  it('trees follow the wood: oakwood mostly oak, birchwood mostly birch, no conifer in wet woods', () => {
    const share = (type: number): number[] => {
      const n = new Array<number>(FIELD_TREES.length).fill(0);
      for (let i = 0; i < 160; i++) for (let j = 0; j < 160; j++) n[pickTree(WOOD_TYPES, type, i * 5.5, j * 5.5, 7, i, j)]!++;
      return n.map((v) => v / 25600);
    };
    expect(share(4)[0]).toBeGreaterThan(0.5);
    expect(share(1)[1]).toBeGreaterThan(0.6);
    expect(share(2)[5]! + share(2)[6]!).toBe(0);
    expect(share(6)[6]).toBeGreaterThan(0.7);
  });
});
