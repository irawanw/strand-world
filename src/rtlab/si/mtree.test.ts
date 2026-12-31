/* mtree.test.ts - P0: reader(writer(x)) == x, including the material pad and v1 fallback. */
import { describe, expect, it } from 'vitest';
import { readMtree, writeMtree, type MtreePack } from './mtree';

const pack: MtreePack = {
  meshes: [{
    name: 'leaf_0',
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
    materials: new Uint8Array([1])
  }],
  trees: [{
    name: 'oak-0', bmin: [-1, 0, -1], bmax: [1, 6, 1],
    parts: [
      { mesh: 0, xform: new Float32Array([1, 0, 0, 2, 0, 1, 0, 0.5, 0, 0, 1, 0]) },
      { mesh: 0, xform: new Float32Array([0, 1, 0, -2, -1, 0, 0, 0.5, 0, 0, 1, 1]) }
    ]
  }]
};

describe('mtree v2 round-trip', () => {
  it('preserves every field through write -> read', () => {
    const bytes = writeMtree(pack);
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe('MTRE');
    const got = readMtree(bytes);
    expect(got).toEqual(pack);
  });

  it('pads materials to a multiple of 4 without leaking pad bytes', () => {
    const bytes = writeMtree(pack);
    // materials section: 1 real byte + 3 pad; the reader must expose only the 1.
    expect(readMtree(bytes).meshes[0]!.materials.length).toBe(1);
  });

  it('accepts a v1 file with zero UVs', () => {
    const got = readMtree(writeMtree(pack, 1));
    expect(got.meshes[0]!.uvs).toEqual(new Float32Array(6));
    expect(got.trees).toEqual(pack.trees);
  });

  it('rejects a truncated file', () => {
    expect(() => readMtree(writeMtree(pack).subarray(0, 20))).toThrow();
  });
});
