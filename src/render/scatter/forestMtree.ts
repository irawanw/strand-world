/* forestMtree.ts - X8 step 1: export OUR forest-form SOTM oak into SI's .mtree.
 * Purpose: the accepted SmartImposter bake (rtlab/si/bakeMain.ts + bake.wgsl) reads .mtree,
 * not three geometry. This adapts the lab's wood and merged-leaf geometries to that format:
 * one mesh per part, one triangle material byte (0 bark, 1 leaf), and an identity part
 * transform (the tree is built in its own local space, y = 0 at the root).
 * Inputs: the hero wood geometry + the merged crown geometries (position/normal/uv/index).
 * Outputs: a MtreePack for writeMtree(); the caller writes a compact .mtree file.
 * Invariants: vertex order and triangle order are preserved, so the bake rasterises exactly
 * the mesh the player sees; UVs keep the leaf sprite's top-left origin (mtree v2).
 * How to change safely: keep material ids in step with rtlab/si/mtree.ts (0 bark, 1 leaf). */
import type * as THREE from 'three';
import type { MtreePack } from '../../rtlab/si/mtree';
import { floats } from '../../rtlab/si/forestMtreeExport';

export interface OakPart {
  readonly geometry: THREE.BufferGeometry;
  /** true for a merged crown, false for the SOTM wood. */
  readonly leaf: boolean;
  readonly name: string;
}

const IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);

/** One tree, one part per source geometry. No scaling: SI bakes at the mesh's own metres. */
export function forestOakMtree(parts: readonly OakPart[], name = 'forest_oak'): MtreePack {
  const meshes = parts.map((p, i) => {
    const g = p.geometry;
    const pos = floats(g, 'position', 3);
    const nrm = floats(g, 'normal', 3);
    const uv = floats(g, 'uv', 2); // leaf sprite uv, top-left origin (mtree v2)
    const idx = g.getIndex();
    const indices = idx ? Uint32Array.from({ length: idx.count }, (_, k) => idx.getX(k))
      : Uint32Array.from({ length: pos.length / 3 }, (_, k) => k);
    return { name: `${p.name}_${i}`, positions: pos, normals: nrm, uvs: uv, indices,
      materials: new Uint8Array(indices.length / 3).fill(p.leaf ? 1 : 0) };
  });
  const bmin: [number, number, number] = [Infinity, Infinity, Infinity];
  const bmax: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) for (let k = 0; k < m.positions.length; k += 3)
    for (let c = 0; c < 3; c++) {
      const v = m.positions[k + c]!;
      if (v < bmin[c]!) bmin[c] = v;
      if (v > bmax[c]!) bmax[c] = v;
    }
  if (!Number.isFinite(bmin[0])) { bmin[0] = bmin[1] = bmin[2] = 0; bmax[0] = bmax[1] = bmax[2] = 0; }
  return { meshes, trees: [{ name, bmin, bmax, parts: meshes.map((_, i) => ({ mesh: i, xform: IDENT.slice() })) }] };
}

/** X8 step 2 fix: stageOakSC STAMPS the leaves into the wood geometry (`sc.leafGeo`) and keeps
 *  `barkIndex` as the wood-only index prefix; every triangle after that prefix is a real leaf.
 *  Split the one geometry into two SI meshes (material 0 bark / 1 leaf) sharing its vertices,
 *  so bake.wgsl photographs the SAME full crown the player sees - not an empty leaf template. */
export function stampedOakMtree(geo: THREE.BufferGeometry, barkIndex: THREE.BufferAttribute,
  name = 'forest_oak_25m', leafStride = 1, leafMinY = -Infinity): MtreePack {
  const sp = floats(geo, 'position', 3);
  const sn = floats(geo, 'normal', 3);
  const su = floats(geo, 'uv', 2);
  const all = Uint32Array.from(geo.getIndex()!.array as ArrayLike<number>);
  const cut = barkIndex.count;
  // A full 343k-leaf bake exceeds the 3060's budget. Keep every Nth leaf CARD and drop cards
  // below leafMinY so the bake rays can see the trunk. Compact vertices to those referenced:
  // BVH build scales with vertex count, not with the index count alone.
  const kept: number[] = [];
  for (let k = cut; k < all.length; k += 6 * leafStride) {
    let maxY = -Infinity;
    for (let j = 0; j < 6 && k + j < all.length; j++) maxY = Math.max(maxY, sp[all[k + j]! * 3 + 1]!);
    if (maxY < leafMinY) continue;
    for (let j = 0; j < 6 && k + j < all.length; j++) kept.push(all[k + j]!);
  }
  const map = new Map<number, number>();
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [];
  const put = (i: number): number => {
    const seen = map.get(i);
    if (seen !== undefined) return seen;
    const n = pos.length / 3;
    map.set(i, n);
    for (let c = 0; c < 3; c++) { pos.push(sp[i * 3 + c]!); nrm.push(sn[i * 3 + c]!); }
    for (let c = 0; c < 2; c++) uv.push(su[i * 2 + c]!);
    return n;
  };
  const wood = Uint32Array.from(all.subarray(0, cut), put);
  const crown = Uint32Array.from(kept, put);
  const bmin: [number, number, number] = [Infinity, Infinity, Infinity];
  const bmax: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < pos.length; k += 3) for (let c = 0; c < 3; c++) {
    const v = pos[k + c]!;
    if (v < bmin[c]!) bmin[c] = v;
    if (v > bmax[c]!) bmax[c] = v;
  }
  if (!Number.isFinite(bmin[0])) { bmin[0] = bmin[1] = bmin[2] = 0; bmax[0] = bmax[1] = bmax[2] = 0; }
  const mesh = (indices: Uint32Array, material: number, meshName: string) => ({
    name: meshName, positions: Float32Array.from(pos), normals: Float32Array.from(nrm),
    uvs: Float32Array.from(uv), indices,
    materials: new Uint8Array(indices.length / 3).fill(material)
  });
  const meshes = [mesh(wood, 0, 'wood'), mesh(crown, 1, 'crown')];
  return { meshes, trees: [{ name, bmin, bmax, parts: meshes.map((_, i) => ({ mesh: i, xform: IDENT.slice() })) }] };
}
