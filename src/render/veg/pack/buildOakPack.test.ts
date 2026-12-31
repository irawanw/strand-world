/* buildOakPack.test.ts - the v3 bake data stage: FULL leaves, indexed wood, real sizes.
 * No GPU here (meshopt wasm + three math only); the atlas bake is gated by the remote harness. */
import { describe, expect, it } from 'vitest';
import { buildOakPack, oakMeta } from './buildOakPack';
import { encodePack, decodePack, WOOD_VERTEX_BYTES, LEAF_INSTANCE_BYTES } from './packTypes';

describe('oak pack v3 data stage', () => {
  it('keeps ALL leaves, L1/L2 are prefixes, wood is indexed', async () => {
    const { data, report } = await buildOakPack(7, 6);
    expect(report.leafCount).toBeGreaterThan(10000); // no 1/64 thinning
    expect(report.l1Prefix).toBe(Math.floor(report.leafCount * 0.5));
    expect(report.l2Prefix).toBe(Math.floor(report.leafCount * 0.25));
    // data buffers are meshopt-ENCODED, so compare the decoded GPU-byte accounting, not raw lengths.
    expect(report.gpuBytes).toBeGreaterThan(report.leafCount * LEAF_INSTANCE_BYTES);
    expect(report.gpuBytes).toBeGreaterThan(report.woodVerts * WOOD_VERTEX_BYTES);
    expect(data.woodVertices.length).toBeLessThan(report.woodVerts * WOOD_VERTEX_BYTES);
    expect(report.woodTris).toBeGreaterThan(0);
    expect(report.axes).toBeGreaterThan(0);
    // R3: full L0 wood + meshopt-simplified L1 (fewer tris) + Morton leaf prefix.
    expect(report.l1WoodTris).toBeLessThan(report.l0WoodTris);
    expect(report.l1WoodTris).toBeGreaterThan(0);
    expect(data.l1WoodVertices.length).toBeGreaterThan(0);
    expect(data.encoded).toEqual({ wood: true, woodIndex: true, leaves: true, l1Wood: true, l1WoodIndex: true });
  }, 200000);

  it('is deterministic and round-trips through the binary format', async () => {
    const a = await buildOakPack(7, 6);
    const b = await buildOakPack(7, 6);
    expect(a.report.genHash).toBe(b.report.genHash);
    expect(Array.from(new Uint8Array(encodePack(a.data)))).toEqual(Array.from(new Uint8Array(encodePack(b.data))));
    const back = decodePack(encodePack(a.data));
    expect(back.leaves.length).toBe(a.data.leaves.length);
    expect(back.woodVertices.length).toBe(a.data.woodVertices.length);
  }, 300000);

  it('measures GPU vs disk bytes and fills meta prefixes', async () => {
    const { report } = await buildOakPack(23, 6);
    expect(report.gpuBytes).toBeGreaterThan(0);
    expect(report.diskBytes).toBeGreaterThan(0);
    expect(report.diskBytes).toBeLessThan(report.gpuBytes); // meshopt helps
    const meta = oakMeta(report, 0, 'oak-0.albedo.png', 'oak-0.normal.png') as {
      kind: string; leaves: { count: number; l1Prefix: number }; atlas: { frames: number; grid: number };
    };
    expect(meta.kind).toBe('oak');
    expect(meta.leaves.count).toBe(report.leafCount);
    expect(meta.leaves.l1Prefix).toBe(report.l1Prefix);
    expect(meta.atlas.frames).toBe(64);
    expect(meta.atlas.grid).toBe(8);
  }, 200000);
});
