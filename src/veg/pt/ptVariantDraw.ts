/* ptVariantDraw.ts - all tree variants of one LOD level drawn by ONE instanced mesh.
 * Purpose: user 12-29 "make variants more different and fix fps": with one bucket set per
 *   variant the stand drew 8x the meshes (main pass + every shadow cascade; spawn fps 21.9 ->
 *   18.3 on the 3060, measured). Here each level's variant geometries are merged into one
 *   geometry, the instances are written grouped by variant, and the mesh issues one
 *   drawIndexedIndirect per variant (three r186 geometry.setIndirect with an offset array):
 *   one render object, one pipeline/bind-group setup, N cheap GPU draws.
 * Inputs: the variants' geometries of one level (same attribute set: one generator).
 * Outputs: mergeVariants() -> { geo, first, count } (index range per variant);
 *   attachVariantIndirect(geo, first, count) -> set(firstInstance[], instanceCount[]).
 * Invariants: needs the WebGPU 'indirect-first-instance' feature (firstInstance != 0 in the
 *   indirect args); without it ptStand keeps one bucket set per variant. Every variant always
 *   issues its draw (instanceCount 0 is a GPU no-op), so the offset array never changes.
 *   three's info.render.triangles over-counts these meshes (it multiplies the whole merged
 *   index by the total instance count): read triangles from the per-variant LOD tris instead.
 * How to change safely: keep the arg layout [indexCount, instanceCount, firstIndex,
 *   baseVertex, firstInstance] (WebGPU drawIndexedIndirect, 5 x u32 = 20 bytes per draw). */
import * as THREE from 'three';
import { IndirectStorageBufferAttribute } from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PlantMesh } from './plantMesh';
import type { PtLod } from './ptBuild';

export interface MergedVariants {
  geo: THREE.BufferGeometry;
  /** first index of variant v in geo.index */
  first: number[];
  /** index count of variant v */
  count: number[];
}

/** Merge one level's variant geometries (indices re-based, no groups). */
export function mergeVariants(geos: readonly THREE.BufferGeometry[]): MergedVariants {
  const first: number[] = [], count: number[] = [];
  let at = 0;
  for (const g of geos) {
    const n = g.index ? g.index.count : g.getAttribute('position')!.count;
    first.push(at); count.push(n); at += n;
  }
  const geo = mergeGeometries(geos as THREE.BufferGeometry[], false);
  if (!geo) throw new Error('[pt] tree variant geometries differ in attributes (merge failed)');
  if (!geo.index) throw new Error('[pt] tree variant merge needs indexed geometry');
  return { geo, first, count };
}

/** One indirect draw per variant on `geo`; returns the per-frame instance range writer. */
export function attachVariantIndirect(geo: THREE.BufferGeometry, first: readonly number[],
  count: readonly number[]): (firstInst: readonly number[], nInst: readonly number[]) => void {
  const n = first.length;
  const args = new Uint32Array(n * 5);
  for (let v = 0; v < n; v++) { args[v * 5] = count[v]!; args[v * 5 + 2] = first[v]!; }
  const attr = new IndirectStorageBufferAttribute(args, 5);
  geo.setIndirect(attr as never, Array.from({ length: n }, (_, v) => v * 20));
  return (firstInst, nInst) => {
    let dirty = false;
    for (let v = 0; v < n; v++) {
      const k = nInst[v] ?? 0, f = k > 0 ? firstInst[v] ?? 0 : 0;
      if (args[v * 5 + 1] !== k || args[v * 5 + 4] !== f) { args[v * 5 + 1] = k; args[v * 5 + 4] = f; dirty = true; }
    }
    if (dirty) attr.needsUpdate = true;
  };
}

type Writer = (firstInst: readonly number[], nInst: readonly number[]) => void;

/** Merge every level of nVar variant LOD chains; `attach(level, which, geo)` hooks the indirect
 *  draws onto a bucket geometry that holds that level's merged index (the merged geo or a clone). */
type Pair = { wood: PlantMesh; leaf: PlantMesh };
/** write(lv, put): put(k0, v) writes variant v's instances from slot k0 and returns the next free
 *  slot; lv -1 = the shadow-only pair. Returns the total instance count. */
export interface MergedWriter { write(lv: number, put: (k0: number, v: number) => number): number }

export function mergeVariantLods(lodsV: ReadonlyArray<readonly PtLod[]>): {
  lods: PtLod[]; hook(buckets: readonly Pair[], shadow: Pair, shadowLevel: number): MergedWriter } {
  const levels = lodsV[0]!.length;
  const m: { wood: MergedVariants; leaf: MergedVariants }[] = [];
  const lods: PtLod[] = [];
  for (let lv = 0; lv < levels; lv++) {
    const wood = mergeVariants(lodsV.map((l) => l[lv]!.wood)), leaf = mergeVariants(lodsV.map((l) => l[lv]!.leaf));
    m.push({ wood, leaf });
    lods.push({ wood: wood.geo, leaf: leaf.geo, woodTris: lodsV[0]![lv]!.woodTris, leafTris: lodsV[0]![lv]!.leafTris });
  }
  const attach = (lv: number, part: 'wood' | 'leaf', geo: THREE.BufferGeometry): Writer =>
    attachVariantIndirect(geo, m[lv]![part].first, m[lv]![part].count);
  return { lods, hook(buckets, shadow, shadowLevel) {
    const pairs = buckets.map((b, lv) => [attach(lv, 'wood', b.wood.geometry), attach(lv, 'leaf', b.leaf.geometry)] as const);
    const sh = [attach(shadowLevel, 'wood', shadow.wood.geometry), attach(shadowLevel, 'leaf', shadow.leaf.geometry)] as const;
    return { write(lv, put) {
      // each variant's instances form one contiguous range [f[v], f[v] + c[v])
      const f: number[] = [], c: number[] = [];
      let k = 0;
      for (let vi = 0; vi < lodsV.length; vi++) { f[vi] = k; k = put(k, vi); c[vi] = k - f[vi]!; }
      const w = lv < 0 ? sh : pairs[lv]!;
      w[0](f, c); w[1](f, c);
      return k;
    } };
  } };
}
