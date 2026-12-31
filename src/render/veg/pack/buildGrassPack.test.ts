/* buildGrassPack.test.ts - P2b patch pack: deterministic blades, full set, v2 format. */
import { describe, expect, it } from 'vitest';
import { buildGrassPack, grassBlades, grassAtlasSource, grassMeta, PATCH_M } from './buildGrassPack';
import { encodePack, decodePack, LEAF_INSTANCE_BYTES } from './packTypes';

describe('grass patch pack', () => {
  it('places a deterministic, full blade set in a 2.5 m patch', () => {
    const a = grassBlades(101), b = grassBlades(101);
    expect(a.length).toBe(b.length);
    expect(a.length).toBeGreaterThan(30);
    expect(a).toEqual(b);
    for (const blade of a) {
      expect(Math.abs(blade.x)).toBeLessThanOrEqual(PATCH_M / 2);
      expect(Math.abs(blade.z)).toBeLessThanOrEqual(PATCH_M / 2);
      expect(blade.scale).toBeGreaterThanOrEqual(0.7);
      expect(blade.scale).toBeLessThanOrEqual(1.3);
    }
  });

  it('packs ALL blades as Morton-prefixed instances (no wood)', async () => {
    const { data, report } = await buildGrassPack(101);
    expect(report.bladeCount).toBe(grassBlades(101).length);
    expect(report.l1Prefix).toBe(Math.floor(report.bladeCount * 0.5));
    expect(report.l2Prefix).toBe(Math.floor(report.bladeCount * 0.25));
    expect(data.woodVertices.length).toBe(0);
    expect(data.leaves.length).toBe(report.diskBytes);
    const back = decodePack(encodePack(data));
    expect(back.leafCount).toBe(report.bladeCount);
    expect(back.leaves.length).toBe(data.leaves.length);
    expect(back.leaves.length).toBeLessThan(report.bladeCount * LEAF_INSTANCE_BYTES); // meshopt helps
  });

  it('bakes an atlas source with one full blade set and fills meta', async () => {
    const { report } = await buildGrassPack(101);
    const src = grassAtlasSource(101);
    expect(src.geometry.getAttribute('position').count).toBeGreaterThan(grassBlades(101).length * 6);
    expect(src.geometry.getAttribute('aPart').count).toBe(src.geometry.getAttribute('position').count);
    const meta = grassMeta(report, 0, 'grass-0.albedo.png', 'grass-0.normal.png') as {
      kind: string; texelScale: number; leaves: { count: number }; atlas: { px: number; grid: number };
    };
    expect(meta.kind).toBe('grass');
    expect(meta.texelScale).toBe(2);
    expect(meta.leaves.count).toBe(report.bladeCount);
    expect(meta.atlas.px).toBe(128);
    expect(meta.atlas.grid).toBe(6);
  });
});
