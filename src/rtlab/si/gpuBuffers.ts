// gpuBuffers.ts - S2: turn the CPU accel into GPU buffers. CWBVH encode (BLAS + TLAS), the cached
// per-group wood LOD pool, the ordered triangle upload, and the per-tree raster row lists.
// One concept: everything that must be uploaded before any pipeline can read the scene.

import { encodeCwbvh } from './cwbvh';
import { hashArrays } from './buildCache';
import { cacheGet, cachePut } from './buildCache';
import { CLUSTER_CFG } from './clusterLod';
import { buildWoodLod, WOOD_LOD_VERSION, type WoodLodData } from './woodLod';

type Accel = ReturnType<typeof import('./accel').buildAccel>;
type MtreePack = import('./mtree').MtreePack;
export type Draw = [number, number, number, number];

export interface BufferOptions {
  device: GPUDevice;
  makeBuffer: (data: ArrayBufferView, usage: GPUBufferUsageFlags) => GPUBuffer;
  accel: Accel;
  pack: MtreePack;
  raster: boolean;
  rasterHeroForce: number;
  width: number;
  height: number;
  treeCount: number;
  /** MS2F: number of mesh slots (S = 4*K); K=1 equals treeCount. */
  slotCount: number;
  result: Record<string, unknown>;
}

export interface GpuBuffers {
  gNodeData: { g: Float32Array; t: Float32Array; triBase: number[]; triCount: number[] };
  tlasCw: ReturnType<typeof encodeCwbvh>;
  woodLod: WoodLodData | null;
  origVertCount: number;
  extT: Float32Array;
  bAcc: GPUBuffer; bNodes: GPUBuffer; bBoxes: GPUBuffer; bVerts: GPUBuffer; bIdx: GPUBuffer;
  bVisMeta: GPUBuffer; bWoodLodX: GPUBuffer;
  slotData: Array<{ list: Uint32Array; draws: Draw[] }>;
}

function encodeMeshes(A: Accel, pack: MtreePack) {
  const mi8 = A.meshInfo, nMesh = pack.meshes.length;
  const bx = A.boxes, bu = new Uint32Array(bx.buffer, bx.byteOffset, bx.length);
  const nodeParts: Float32Array[] = [], triParts: Float32Array[] = [];
  const triBase: number[] = [], triCount: number[] = [];
  let nodeOff = 0, triOff = 0;
  for (let m = 0; m < nMesh; m++) {
    const cw = encodeCwbvh(A.nodes, mi8[m * 8 + 3]!, 3);
    const cu = new Uint32Array(cw.nodes.buffer);
    for (let k = 0; k < cw.nodeCount; k++) {
      cu[k * 20 + 4] = (cu[k * 20 + 4]! + nodeOff) >>> 0;
      cu[k * 20 + 5] = (cu[k * 20 + 5]! + triOff * 3) >>> 0;
    }
    mi8[m * 8 + 5] = nodeOff;
    const t = new Float32Array(cw.prims.length * 12), tu = new Uint32Array(t.buffer);
    const boxBase = mi8[m * 8 + 4]!;
    for (let j = 0; j < cw.prims.length; j++) {
      const tri = bu[(boxBase + cw.prims[j]!) * 8 + 3]!;
      for (let k = 0; k < 3; k++) {
        const vi = A.indices[tri * 3 + k]! * 3, o = j * 12 + k * 4;
        t[o] = A.verts[vi]!; t[o + 1] = A.verts[vi + 1]!; t[o + 2] = A.verts[vi + 2]!;
      }
      tu[j * 12 + 3] = tri;
    }
    nodeParts.push(cw.nodes); triParts.push(t);
    triBase.push(triOff); triCount.push(cw.prims.length);
    nodeOff += cw.nodeCount; triOff += cw.prims.length;
  }
  const g = new Float32Array(nodeOff * 20); let p = 0;
  for (const x of nodeParts) { g.set(x, p); p += x.length; }
  const t = new Float32Array(triOff * 12); p = 0;
  for (const x of triParts) { t.set(x, p); p += x.length; }
  return { gNodeData: { g, t, triBase, triCount }, tlasCw: encodeCwbvh(A.tlasNodes, 0, 1) };
}

async function loadWood(pack: MtreePack, enabled: boolean, result: Record<string, unknown>): Promise<WoodLodData | null> {
  if (!enabled || pack.meshes.length === 0) return null; // I2a: impostor-only pack has no wood
  // The reference SI pack keeps wood at slot 2. A single-tree bake pack has only two meshes
  // (wood, crown), so fall back to the first bark-material mesh instead of indexing past the end.
  const wm = pack.meshes[2]?.materials[0] === 0 ? pack.meshes[2]!
    : pack.meshes.find((m) => m.materials[0] === 0) ?? pack.meshes[0]!;
  const nums = new Float32Array(Object.values(CLUSTER_CFG).filter((v) => typeof v === 'number') as number[]);
  const k = `wood${WOOD_LOD_VERSION}_${hashArrays(wm.indices, wm.positions)}_${hashArrays(nums)}`;
  const e = await cacheGet(k);
  let wood: WoodLodData;
  if (e) wood = { tris: e.arrays.tris as Float32Array, meta: e.arrays.meta as Uint32Array,
    groups: e.meta.groups as WoodLodData['groups'], totalTris: e.meta.totalTris as number, buildMs: 0 };
  else {
    wood = await buildWoodLod(wm.indices, wm.positions);
    await cachePut(k, { meta: { groups: wood.groups, totalTris: wood.totalTris }, arrays: { tris: wood.tris, meta: wood.meta } });
  }
  console.error('[N1B] woodLod', JSON.stringify({ groups: wood.groups.length, totalTris: wood.totalTris, buildMs: Math.round(wood.buildMs) }));
  result.woodLodInfo = { groups: wood.groups.length, totalTris: wood.totalTris, buildMs: Math.round(wood.buildMs) };
  return wood;
}

export async function buildGpuBuffers(o: BufferOptions): Promise<GpuBuffers> {
  const { device: d, makeBuffer: mk, accel: A, pack } = o;
  const bAcc = d.createBuffer({ size: o.width * o.height * 16,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  const t0 = performance.now();
  const { gNodeData, tlasCw } = encodeMeshes(A, pack);
  const old = A.tlasBoxes.slice();
  for (let k = 0; k < tlasCw.prims.length; k++) A.tlasBoxes.set(old.subarray(tlasCw.prims[k]! * 8, tlasCw.prims[k]! * 8 + 8), k * 8);
  console.error('[SI] cwbvh build ms', (performance.now() - t0).toFixed(0), 'blasNodes', gNodeData.g.length / 20, 'tlasNodes', tlasCw.nodeCount);
  const woodLod = await loadWood(pack, o.raster, o.result);
  const origVertCount = gNodeData.t.length / 4;
  const extT = woodLod ? ((): Float32Array => {
    const x = new Float32Array(gNodeData.t.length + woodLod.tris.length);
    x.set(gNodeData.t, 0); x.set(woodLod.tris, gNodeData.t.length); return x;
  })() : gNodeData.t;
  const bNodes = mk(gNodeData.g, GPUBufferUsage.STORAGE);
  const allBoxes = new Float32Array(A.boxes.length + A.tlasBoxes.length);
  allBoxes.set(A.boxes, 0); allBoxes.set(A.tlasBoxes, A.boxes.length);
  const bBoxes = mk(allBoxes, GPUBufferUsage.STORAGE);
  const bVerts = mk(extT, GPUBufferUsage.STORAGE), bIdx = mk(A.indices, GPUBufferUsage.STORAGE);
  const visMeta = new Uint32Array(extT.length / 4).fill(0xffffffff);
  if (woodLod) visMeta.set(woodLod.meta, origVertCount);
  const bVisMeta = mk(visMeta, GPUBufferUsage.STORAGE);
  const bWoodLodX = d.createBuffer({ size: Math.max(4, o.slotCount * (woodLod?.groups.length ?? 1) * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const slotData: Array<{ list: Uint32Array; draws: Draw[] }> = [];
  for (let ti = 0; ti < A.treeOffsets.length; ti++) {
    const tm = A.heroByTree.get(ti) ?? new Map<number, number[]>();
    let lo = 0; const ls: number[] = [], dr: Draw[] = [];
    for (const [mesh, l] of [...tm.entries()].sort((a, b) => a[0] - b[0])) {
      for (const ix of l) ls.push(ix);
      dr.push([gNodeData.triCount[mesh]! * 3, l.length, gNodeData.triBase[mesh]! * 3, lo]); lo += l.length;
    }
    slotData.push({ list: Uint32Array.from(ls), draws: dr });
  }
  void o.rasterHeroForce;
  return { gNodeData, tlasCw, woodLod, origVertCount, extT, bAcc, bNodes, bBoxes, bVerts, bIdx,
    bVisMeta, bWoodLodX, slotData };
}
