/* forestMtree.test.ts - the forest oak survives write->read with bark/leaf ids intact. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { readMtree, writeMtree } from '../../rtlab/si/mtree';
import { forestOakMtree } from './forestMtree';
import { siContractMtree } from '../../rtlab/si/forestMtreeExport';
import { bakeMergedLeaves } from '../veg/mergedLeaves';
import { leafTemplate, tierRow } from '../veg/oakLeaf';
import { leafInstanceXform } from '../veg/oakLeafXform';
import { OAK_LAB_LEAF } from '../../config/oakLab';
import type { LeafInstance } from '../veg/tree/leaves';

function triangle(x: number, y: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([x, 0, 0, x + 1, 0, 0, x, y, 0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
  g.setIndex([0, 1, 2]);
  return g;
}

describe('forest oak -> SI .mtree', () => {
  it('round-trips wood (0) and leaf (1) triangles, uvs and bounds', () => {
    const pack = forestOakMtree([
      { geometry: triangle(0, 12), leaf: false, name: 'wood' },
      { geometry: triangle(0.5, 25), leaf: true, name: 'crown' }
    ], 'forest_oak_test');
    const got = readMtree(writeMtree(pack));
    expect(got.trees[0]!.name).toBe('forest_oak_test');
    expect(got.meshes.map((m) => Array.from(m.materials))).toEqual([[0], [1]]);
    expect(Array.from(got.meshes[1]!.uvs)).toEqual([0, 0, 1, 0, 0, 1]);
    expect(Array.from(got.meshes[1]!.positions)).toEqual([0.5, 0, 0, 1.5, 0, 0, 0.5, 25, 0]);
    expect(got.trees[0]!.bmin).toEqual([0, 0, 0]);
    expect(got.trees[0]!.bmax).toEqual([1.5, 25, 0]);
    expect(got.trees[0]!.parts.map((p) => p.mesh)).toEqual([0, 1]);
    expect(Array.from(got.trees[0]!.parts[0]!.xform)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  });

  it('writes a sequential index when the geometry has none', () => {
    const pack = forestOakMtree([{ geometry: triangle(0, 1), leaf: true, name: 'crown' }]);
    expect(Array.from(pack.meshes[0]!.indices)).toEqual([0, 1, 2]);
  });
});

const testItems: readonly LeafInstance[] = Array.from({ length: 1000 }, (_, i) => ({
  p: [i * 0.013, 2 + (i % 37) * 0.07, -3 + (i % 53) * 0.05] as [number, number, number],
  clump: [0, 2, 0] as [number, number, number],
  rank: i / 1000, turnRank: 0.5, densityRank: i / 1000, birth: 0.8,
  axis: [0, 1, 0] as [number, number, number],
  face: [1, 0, 0] as [number, number, number],
  u: [0, 0, 1] as [number, number, number],
  metamer: i, shoot: i, size: 0.1 + (i % 7) * 0.01, light: 0.7
}));

describe('SI pack contract (ADDENDUM 9.2)', () => {
  it('puts the leaf template LAST, one leaf part per placed leaf, wood first', () => {
    const pack = siContractMtree(triangle(0, 12), testItems, OAK_LAB_LEAF);
    expect(pack.meshes.map((m) => m.materials[0])).toEqual([0, 1]);
    expect(pack.meshes[1]!.name).toBe('leaf_t0');
    expect(pack.trees[0]!.parts.length).toBe(testItems.length + 1);
    expect(pack.trees[0]!.parts[0]!.mesh).toBe(0);
    expect(pack.trees[0]!.parts.slice(1).every((p) => p.mesh === 1)).toBe(true);
  });

  it('xform x template equals every stand-mesh leaf vertex within 1 mm (1000 leaves)', () => {
    const geo = bakeMergedLeaves(testItems, OAK_LAB_LEAF, 1);
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const tmpl = leafTemplate(tierRow(OAK_LAB_LEAF, 1));
    const per = tmpl.pos.length / 3;
    expect(pos.count).toBe(testItems.length * per);
    let worst = 0;
    for (let i = 0; i < testItems.length; i++) {
      const m = leafInstanceXform(testItems[i]!, OAK_LAB_LEAF);
      for (let k = 0; k < per; k++) {
        const lx = tmpl.pos[k * 3]!, ly = tmpl.pos[k * 3 + 1]!, lz = tmpl.pos[k * 3 + 2]!;
        const ex = m[0]! * lx + m[4]! * ly + m[8]! * lz + m[3]!;
        const ey = m[1]! * lx + m[5]! * ly + m[9]! * lz + m[7]!;
        const ez = m[2]! * lx + m[6]! * ly + m[10]! * lz + m[11]!;
        const v = i * per + k;
        worst = Math.max(worst, Math.hypot(ex - pos.getX(v), ey - pos.getY(v), ez - pos.getZ(v)));
      }
    }
    expect(worst).toBeLessThan(0.001);
  });
});
