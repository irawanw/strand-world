/* Unit tests for the P2a rank pass: leaf grouping (crossed quads -> one rank),
 * the [bark][mark][leaves-by-rank] index layout, the prefix table, and the
 * determinism the whole spike rests on (same seed = same order, ever). */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  buildFarMesh, dropSliverTris, farPrefixFor, groupLeaves, leafPrefixFor, rankTreeMesh,
  type Simplifier
} from './treeRank';

/** A toy merged tree: 1 bark tri, 1 mark tri, 2 leaves of 2 crossed quads each
 * (4 tris per leaf), with the leaf tris deliberately NOT adjacent in the index -
 * exactly the shape mergeParts hands over. */
function toyTree(): THREE.BufferGeometry {
  const position = new Float32Array([
    // bark 0-2
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    // mark 3-5
    0, 0, 1, 1, 0, 1, 0, 1, 1,
    // leaf A (centre 10,5,0): quad 6-9 horizontal, quad 10-13 vertical
    9, 5, -1, 11, 5, 1, 9, 5, 1, 11, 5, -1,
    9, 4, 0, 11, 6, 0, 9, 6, 0, 11, 4, 0,
    // leaf B (centre 20,6,3): quads 14-17 / 18-21
    19, 6, 2, 21, 6, 4, 19, 6, 4, 21, 6, 2,
    19, 5, 3, 21, 7, 3, 19, 7, 3, 21, 5, 3
  ]);
  const aPart = new Float32Array([
    0, 0, 0, 2, 2, 2,
    1, 1, 1, 1, 1, 1, 1, 1,
    1, 1, 1, 1, 1, 1, 1, 1
  ]);
  const index = [
    0, 1, 2, // bark
    6, 7, 8, // leaf A q1 t1
    3, 4, 5, // mark
    10, 11, 12, // leaf A q2 t1
    6, 7, 9, // leaf A q1 t2
    14, 15, 16, // leaf B q1 t1
    10, 11, 13, // leaf A q2 t2
    18, 19, 20, // leaf B q2 t1
    14, 15, 17, // leaf B q1 t2
    18, 19, 21 // leaf B q2 t2
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('aPart', new THREE.BufferAttribute(aPart, 1));
  geo.setIndex(index);
  return geo;
}

describe('groupLeaves', () => {
  it('pairs tris into quads and quads into leaves by centre', () => {
    const geo = toyTree();
    const pos = (geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const idx = geo.getIndex()!;
    const leafTris: number[][] = [];
    const aPart = (geo.getAttribute('aPart') as THREE.BufferAttribute).array as Float32Array;
    for (let t = 0; t < idx.count / 3; t++) {
      const v = [idx.getX(t * 3), idx.getX(t * 3 + 1), idx.getX(t * 3 + 2)]!;
      if (aPart[v[0]!]! > 0.5 && aPart[v[0]!]! < 1.5) leafTris.push(v);
    }
    const leaves = groupLeaves(pos, leafTris);
    expect(leaves.length).toBe(2);
    for (const l of leaves) expect(l.tris.length).toBe(4);
    const centres = leaves.map((l) => `${l.cx.toFixed(2)},${l.cy.toFixed(2)},${l.cz.toFixed(2)}`).sort();
    expect(centres).toEqual(['10.00,5.00,0.00', '20.00,6.00,3.00']);
  });
});

describe('rankTreeMesh', () => {
  it('writes [bark][mark][leaves] and counts every part', () => {
    const r = rankTreeMesh(toyTree(), 7, 0);
    expect(r.leafCount).toBe(2);
    expect(r.leafQuadCount).toBe(4);
    expect(r.barkIndexCount).toBe(6); // one bark tri + one mark tri
    expect(r.markIndexCount).toBe(3);
    expect(r.leafIndexCount).toBe(24);
    expect(r.index.length).toBe(30);
    expect(Array.from(r.index.slice(0, 3))).toEqual([0, 1, 2]);
    expect(Array.from(r.index.slice(3, 6))).toEqual([3, 4, 5]);
    expect(r.leafPrefix[0]).toBe(6);
    expect(r.leafPrefix[r.leafCount]).toBe(30);
    expect(r.leafPrefix[1]! - r.leafPrefix[0]!).toBe(12); // one whole leaf per step
  });
  it('gives every leaf vertex its rank and its centre', () => {
    const r = rankTreeMesh(toyTree(), 7, 0);
    const ranks = new Set<number>();
    for (let v = 6; v < 22; v++) ranks.add(r.aRank[v]!);
    expect([...ranks].sort()).toEqual([0, 0.5]);
    expect(r.aRank[0]).toBe(0); // bark never ranks
    let foundA = 0;
    for (let v = 6; v < 22; v++) {
      if (r.aLeafC[v * 3] === 10 && r.aLeafC[v * 3 + 2] === 0) foundA++;
    }
    expect(foundA).toBe(8); // leaf A's 8 vertices
  });
  it('is deterministic in (seed, variant) and differs between variants', () => {
    const a = rankTreeMesh(toyTree(), 7, 0);
    const b = rankTreeMesh(toyTree(), 7, 0);
    expect(Array.from(a.index)).toEqual(Array.from(b.index));
    expect(Array.from(a.aRank)).toEqual(Array.from(b.aRank));
    const c = rankTreeMesh(toyTree(), 7, 1);
    // 2 leaves: the other variant must flip the order (rank 0 <-> rank 0.5)
    expect(Array.from(c.aRank)).not.toEqual(Array.from(a.aRank));
  });
  it('leafPrefixFor picks whole leaves only', () => {
    const r = rankTreeMesh(toyTree(), 7, 0);
    expect(leafPrefixFor(r, 0)).toBe(6);
    expect(leafPrefixFor(r, 0.2)).toBe(6); // rounds to 0 of 2 leaves
    expect(leafPrefixFor(r, 0.5)).toBe(18);
    expect(leafPrefixFor(r, 1)).toBe(30);
  });
});

describe('farPrefixFor (P2c step 2)', () => {
  it('maps a leaf frac onto the far index [simplified bark][mark][leaf run]', () => {
    const r = rankTreeMesh(toyTree(), 7, 0);
    // toy: 6 bark+mark units (3 of it mark); a 2-tri simplified bark = 6 units.
    expect(farPrefixFor(r, 2, 0)).toBe(9); // bark + mark, no leaves
    expect(farPrefixFor(r, 2, 0.5)).toBe(21); // + one leaf (12 units)
    expect(farPrefixFor(r, 2, 1)).toBe(33); // + both leaves
    // the far bucket's prefix is always inside the mid bucket's whole index
    expect(farPrefixFor(r, 2, 0.12)).toBeLessThan(farPrefixFor(r, 2, 0.35));
  });
});

/** The P2d step 1 toy: a bark whose decimation returns one real triangle plus
 * two coincident-vertex HAIRLINES (vert 3 sits 22 mm from vert 1, vert 4 22 mm
 * from vert 2) - the exact shape meshoptimizer's `simplify` hands back at a
 * 10 % target on ez-tree's unwelded branch tubes, and the exact shape that
 * rasterized as the white dotted line in the P2c `pair_start_crop` B half. */
function sliverTree(): THREE.BufferGeometry {
  const position = new Float32Array([
    // bark 0-4: a 2 m triangle plus two near-duplicate tips
    0, 0, 0, 2, 0, 0, 0, 2, 0, 2.02, 0, 0.01, 0.01, 2, 0.02,
    // mark 5-7 (the flat ellipse, 1 m above the bark's plane)
    0, 0, 1, 1, 0, 1, 0, 1, 1,
    // one leaf (centre 10,5,0): two crossed quads, 8 verts
    9, 5, -1, 11, 5, 1, 9, 5, 1, 11, 5, -1,
    9, 4, 0, 11, 6, 0, 9, 6, 0, 11, 4, 0
  ]);
  const aPart = new Float32Array([0, 0, 0, 0, 0, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('aPart', new THREE.BufferAttribute(aPart, 1));
  geo.setIndex([0, 1, 2, 5, 6, 7, 8, 9, 10, 8, 9, 11, 12, 13, 14, 12, 13, 15]);
  return geo;
}

/** A fake simplifier: the wasm is not in the Node test env, and the shape of
 * what it returns is what this pass has to survive. */
const fakeSimplifier = (out: number[]) =>
  ({ supported: true, simplify: () => [new Uint32Array(out), 0] }) as unknown as Simplifier;

describe('dropSliverTris (P2d step 1)', () => {
  it('keeps a real triangle and drops the hairline and the point', () => {
    const pos = new Float32Array([
      0, 0, 0, 1, 0, 0, 0, 1, 0, // real: altitude 0.707
      0, 0, 0, 1.2, 0, 0, 0.0002, 0, 0.0001, // hairline: altitude ~0.0001
      3, 0, 0, 3, 0, 0, 3, 0, 0 // point: zero edges
    ]);
    const kept = dropSliverTris(new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8]), pos, 3, 0.05);
    expect(Array.from(kept)).toEqual([0, 1, 2]);
  });
});

describe('buildFarMesh (P2d step 1: the far bark carries no hairline)', () => {
  it('drops the slivers the simplifier returned and cuts the counts from what is left', () => {
    const geo = sliverTree();
    const r = rankTreeMesh(geo, 7, 0);
    // bark 1 tri, mark 1 tri, one leaf of 4 tris; the fake decimation answers 3 tris.
    const built = buildFarMesh(geo, r, fakeSimplifier([0, 1, 2, 1, 3, 2, 0, 4, 2]), 0.35, 0.1, 0.01, 0.05);
    expect(built.farBarkTris).toBe(1);
    const idx = built.geo.getIndex()!;
    expect(idx.count).toBe(3 + r.markIndexCount + (leafPrefixFor(r, 0.35) - r.barkIndexCount));
    expect(Array.from(idx.array as Uint32Array).slice(0, 3)).toEqual([0, 1, 2]);
  });

  it('keeps every far-index triangle inside its own part bounding box (+5 cm)', () => {
    const geo = sliverTree();
    const r = rankTreeMesh(geo, 7, 0);
    const built = buildFarMesh(geo, r, fakeSimplifier([0, 1, 2, 1, 3, 2, 0, 4, 2]), 0.35, 0.1, 0.01, 0.05);
    const pos = (geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const aPart = (geo.getAttribute('aPart') as THREE.BufferAttribute).array as Float32Array;
    const box = new Map<number, number[]>();
    for (let v = 0; v < pos.length / 3; v++) {
      const p = Math.round(aPart[v]!);
      const b = box.get(p) ?? [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let k = 0; k < 3; k++) {
        b[k] = Math.min(b[k]!, pos[v * 3 + k]!);
        b[k + 3] = Math.max(b[k + 3]!, pos[v * 3 + k]!);
      }
      box.set(p, b);
    }
    const idx = built.geo.getIndex()!;
    for (let t = 0; t < idx.count / 3; t++) {
      const parts = new Set<number>();
      for (let k = 0; k < 3; k++) parts.add(Math.round(aPart[idx.getX(t * 3 + k)!]!));
      // a part's triangles never mix parts (the range bug the brief named)
      expect(parts.size).toBe(1);
      const b = box.get([...parts][0]!)!;
      for (let k = 0; k < 3; k++) {
        const v = idx.getX(t * 3 + k)!;
        for (let a = 0; a < 3; a++) {
          const c = pos[v * 3 + a]!;
          expect(c).toBeGreaterThanOrEqual(b[a]! - 0.05);
          expect(c).toBeLessThanOrEqual(b[a + 3]! + 0.05);
        }
      }
    }
  });
});
