/* bladeAdapter.test.ts - the second kind on the shared builder: placements -> merged
 *   levels with monotonic cost and correct attribute packing. */
import { describe, it, expect, beforeAll } from 'vitest';
import { loadSimplifier } from './build';
import type { Simplifier } from './connected';
import { bladeParts, buildBladeLevels, ribbonOutline, type BladePlacement } from './bladeAdapter';
import type { LodBuildCfg } from './types';

let simp: Simplifier;
beforeAll(async () => { simp = await loadSimplifier(); });

function blades(): BladePlacement[] {
  const out: BladePlacement[] = [];
  for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) {
    out.push({ p: [i - 6, 0, j - 6], q: [0, 0, 0, 1], size: 0.4,
      tmpl: 0, light: 1, rank: (i * 12 + j) / 144 });
  }
  return out;
}

function cfg(): LodBuildCfg {
  return { levelCount: 3, errorM: [0.001, 0.01, 0.1], keepFrac: [1, 1, 1],
    tier: [0, 1, 2], maxGrowth: 2.5, attrWeights: [0.5, 0.5, 0.5, 0.08, 0.08],
    pxM: [0.001, 0.01, 0.1] };
}

describe('blade kind on the generic builder', () => {
  it('has no connected body and carries light/rank per element', () => {
    const parts = bladeParts(blades(), [[ribbonOutline(4), ribbonOutline(2), ribbonOutline(1)]]);
    expect(parts.connected.length).toBe(0);
    expect(parts.elements[0]!.size.length).toBe(144);
    expect(parts.elements[0]!.extra.length).toBe(288);
  });

  it('produces cheaper levels with coarser outlines', () => {
    const L = buildBladeLevels(blades(),
      [[ribbonOutline(4), ribbonOutline(2), ribbonOutline(1)]], cfg(), simp);
    expect(L.length).toBe(3);
    expect(L[0]!.elements).toBeGreaterThan(L[1]!.elements);
    expect(L[1]!.tris).toBeGreaterThan(L[2]!.tris);
    for (const l of L) {
      expect(l.geo.aPart.includes(1)).toBe(true);
      expect(l.geo.aPart.includes(0)).toBe(false);
      for (let i = 0; i < l.geo.idx.length; i++) expect(l.geo.idx[i]!).toBeLessThan(l.geo.pos.length / 3);
    }
  });

  it('is deterministic', () => {
    const outlines = [[ribbonOutline(4), ribbonOutline(2), ribbonOutline(1)]];
    const a = buildBladeLevels(blades(), outlines, cfg(), simp);
    const b = buildBladeLevels(blades(), outlines, cfg(), simp);
    for (let k = 0; k < a.length; k++) {
      expect(Buffer.from(a[k]!.geo.pos.buffer)).toEqual(Buffer.from(b[k]!.geo.pos.buffer));
    }
  });
});
