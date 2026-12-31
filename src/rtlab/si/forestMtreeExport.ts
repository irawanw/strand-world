/* forestMtreeExport.ts - X8 ADDENDUM 9.2: build an SI-contract .mtree for our 25 m oak in the
 * family-neutral rtlab/si module (the render/scatter -> render/veg import would break the
 * SCALE_ARCHITECTURE 4.4 guard). ONE wood mesh + ONE leaf-template mesh LAST + one part per
 * leaf, exactly like the reference pack, so bake p0, Morton leaf LOD and the wood picker agree.
 * Inputs: SOTM wood geometry, the LeafInstance list that placed the stand crown, blade config.
 * Output: MtreePack for writeMtree(). Invariants: the leaf xforms are the SAME numbers
 * bakeMergedLeaves uses; forestMtree.test.ts proves 1000 leaves match within 1 mm. */
import type * as THREE from 'three';
import { leafTemplate, tierRow } from '../../render/veg/oakLeaf';
import { leafInstanceXform, type LeafPlacement } from '../../render/veg/oakLeafXform';
export type { LeafPlacement } from '../../render/veg/oakLeafXform';
import type { OakLeaf3d } from '../../config/oakLab';

/** Shared attribute reader (also used by the scatter-side forestMtree.ts) - one copy. */
export function floats(g: THREE.BufferGeometry, name: string, item: number): Float32Array {
  const a = g.getAttribute(name);
  if (!a) return new Float32Array(g.getAttribute('position').count * item);
  const out = new Float32Array(a.count * item);
  for (let i = 0; i < a.count; i++) for (let c = 0; c < item; c++) out[i * item + c] = a.getComponent(i, c);
  return out;
}

const IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);

export function siContractMtree(wood: THREE.BufferGeometry, items: readonly LeafPlacement[],
  blade: OakLeaf3d, name = 'forest_oak_25m'): MtreePack {
  const wpos = floats(wood, 'position', 3), wnrm = floats(wood, 'normal', 3), wuv = floats(wood, 'uv', 2);
  const widx = wood.getIndex()!;
  const woodMesh = {
    name: 'wood_0', positions: wpos, normals: wnrm, uvs: wuv,
    indices: Uint32Array.from({ length: widx.count }, (_, k) => widx.getX(k)),
    materials: new Uint8Array(widx.count / 3) // 0 = bark
  };
  const tmpl = leafTemplate(tierRow(blade, 1)); // the rounded L0 leaf the stand crown draws
  const n = tmpl.pos.length / 3;
  const leafMesh = {
    name: 'leaf_t0',
    positions: Float32Array.from(tmpl.pos), normals: Float32Array.from(tmpl.nrm),
    uvs: Float32Array.from(tmpl.uv),
    indices: Uint32Array.from({ length: n }, (_, i) => i),
    materials: new Uint8Array(n / 3).fill(1) // 1 = leaf
  };
  const bmin: [number, number, number] = [Infinity, Infinity, Infinity];
  const bmax: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < wpos.length; k += 3) for (let c = 0; c < 3; c++) {
    bmin[c] = Math.min(bmin[c]!, wpos[k + c]!); bmax[c] = Math.max(bmax[c]!, wpos[k + c]!);
  }
  let extent = 0;
  for (let k = 0; k < tmpl.pos.length; k += 3)
    extent = Math.max(extent, Math.hypot(tmpl.pos[k]!, tmpl.pos[k + 1]!, tmpl.pos[k + 2]!));
  const parts: Array<{ mesh: number; xform: Float32Array }> = [{ mesh: 0, xform: IDENT.slice() }];
  for (const it of items) {
    const m = leafInstanceXform(it, blade);
    parts.push({ mesh: 1, xform: m });
    const reach = extent * Math.max(Math.hypot(m[0]!, m[1]!, m[2]!), Math.hypot(m[4]!, m[5]!, m[6]!), Math.hypot(m[8]!, m[9]!, m[10]!));
    for (let c = 0; c < 3; c++) {
      const v = m[c * 4 + 3]!;
      bmin[c] = Math.min(bmin[c]!, v - reach); bmax[c] = Math.max(bmax[c]!, v + reach);
    }
  }
  return { meshes: [woodMesh, leafMesh], trees: [{ name, bmin, bmax, parts }] };
}

import type { MtreePack } from './mtree';
