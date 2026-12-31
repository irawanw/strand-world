/* OAK1-L10a: the leaf LOD picks a tier by distance, and its index never contains a sprite card. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { pickTiers, tierBands, tierIndex } from './oakLeafLod';

const ROW = { lodNear: 8, lodMid: 30, lodFade: 2.5 };

/** Four homogeneous triangles, 3 verts each: bark, a sprite card, then one leaf per tier. */
function tree(): THREE.BufferGeometry {
  const parts = [0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
  const ranks = new Array(15).fill(0);
  ranks[6] = ranks[7] = ranks[8] = -1; // the near tier
  ranks[9] = ranks[10] = ranks[11] = -2; // the mid tier
  ranks[12] = ranks[13] = ranks[14] = -3; // the far tier
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(15 * 3), 3));
  g.setAttribute('aPart', new THREE.BufferAttribute(Float32Array.from(parts), 1));
  g.setAttribute('aRank', new THREE.BufferAttribute(Float32Array.from(ranks), 1));
  g.setIndex(new THREE.BufferAttribute(Uint32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]), 1));
  return g;
}

const verts = (a: THREE.BufferAttribute): number[] => Array.from(a.array as Uint32Array);

describe('oakLeafLod', () => {
  it('picks one tier far from a band and two inside one, and keeps the bands monotonic', () => {
    expect(pickTiers(1, ROW)).toEqual([0]);
    expect(pickTiers(8, ROW)).toEqual([0, 1]); // inside the near fade band
    expect(pickTiers(15, ROW)).toEqual([1]);
    expect(pickTiers(30, ROW)).toEqual([1, 2]);
    expect(pickTiers(80, ROW)).toEqual([2]);
    expect(tierBands([0], ROW)[0]).toBeGreaterThan(tierBands([2], ROW)[1]); // tier 0 never clipped
    expect(tierBands([0, 1], ROW)).toEqual([8, 30, 2.5, 0]); // the real bands only in the overlap
  });

  it('OAK3-5c: the macro tier owns < 0.5 m and never changes the far tiers', () => {
    const withMacro = { ...ROW, lodMacro: 0.5, macroFade: 0.1 };
    expect(pickTiers(0.2, withMacro)).toEqual([3]);
    expect(pickTiers(0.5, withMacro)).toEqual([3, 0]); // dithered cross-fade, no pop
    expect(pickTiers(2, withMacro)).toEqual([0]);
    expect(pickTiers(80, withMacro)).toEqual([2]);
    expect(tierBands([3], withMacro)[3]).toBeGreaterThan(1e8); // sole tier is never clipped
    expect(tierBands([3, 0], withMacro)[3]).toBe(0.5);
    expect(pickTiers(0.2, ROW)).toEqual([0]); // no macro row -> 3-tier behaviour
  });

  it('draws bark plus the asked tiers only, and never a sprite card', () => {
    const g = tree();
    expect(verts(tierIndex(g, [0]))).toEqual([0, 1, 2, 6, 7, 8]);
    expect(verts(tierIndex(g, [1]))).toEqual([0, 1, 2, 9, 10, 11]);
    expect(verts(tierIndex(g, [0, 1]))).toEqual([0, 1, 2, 6, 7, 8, 9, 10, 11]);
    expect(verts(tierIndex(g, [2])).length).toBe(6);
    expect(verts(tierIndex(g, [0, 1, 2])).length).toBe(12);
    expect(verts(tierIndex(g, [0, 1, 2]))).not.toContain(3); // the card quad, in no list
  });
});
