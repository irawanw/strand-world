/* buildOakPack.ts - v2 bake data stage (planner C2-fix 13:20). Full oak, no thinning.
 *
 * Wood stays INDEXED and is quantised to 16 B/vertex; ALL leaves are 16 B instance records in
 * Morton order (L1/L2 are prefixes). Both buffers are meshopt-encoded for disk. The atlas is
 * baked from this same full object (MATCH RULE 1). This module is the offline half: it needs no
 * renderer, only three's math for the leaf quaternion.
 *
 * Inputs: seed + heightM. Outputs: PackData + a measured report (GPU bytes, on-disk bytes).
 * Invariants: deterministic; genHash pins (profile, seed, heightM, BUILD_VERSION). L1/L2 are
 *   strict prefixes of the Morton-sorted leaf list — zero extra bytes for the LODs.
 * How to change safely: any layout change bumps PACK_VERSION and re-bakes all variants. */
import * as THREE from 'three';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { buildTreeData, BUILD_VERSION } from '../../shared/buildData';
import { defaultProfile } from '../../../config/trees/profile';
import { OAK_SC_V1, OAK_SC_TUBES_V1 } from '../../../config/oakSC';
import { OAK_LAB_LEAF_TEX } from '../../../config/oakLab';
import { buildSCTubes } from '../scTubes';
import { bakeOakLeafTexture } from '../oakLeafTexture';
import { unpackLeaves } from '../../shared/buildData';
import {
  WOOD_VERTEX_BYTES, LEAF_INSTANCE_BYTES, quantPos, octEncode8, toHalf, morton3,
  lodScaleFor, cullFor, type PackData
} from './packTypes';

/** Pack wood: low-LOD rings (the game's `?wood=low`), still fully INDEXED. */
export const PACK_WOOD = {
  ...OAK_SC_TUBES_V1,
  segments: [2, 3, 5, 8, 12] as number[],
  bigRMinSegments: 8,
  tipSkipFrac: 0.14
} as typeof OAK_SC_TUBES_V1;

export interface OakBuildReport {
  seed: number;
  heightM: number;
  genHash: string;
  woodVerts: number;
  woodTris: number;
  leafCount: number;
  l1Prefix: number;
  l2Prefix: number;
  axes: number;
  bounds: [number, number, number, number, number, number];
  /** decoded (GPU) bytes = wood+indices+leaves+wind */
  gpuBytes: number;
  /** meshopt-encoded (on-disk, pre-gzip) bytes */
  diskBytes: number;
  /** R3 L0 wood (full rings): verts/tris before simplification */
  l0WoodVerts: number;
  l0WoodTris: number;
  /** R3 L1 wood (meshopt-simplified to half the triangles) */
  l1WoodVerts: number;
  l1WoodTris: number;
  l1SimplifyError: number;
}

function genHashOf(seed: number, heightM: number, leafDensity: number): string {
  const s = JSON.stringify({ profile: { ...defaultProfile(), heightM, leafDensity }, seed, v: BUILD_VERSION });
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Quantise one wood vertex into 16 B: pos u16x3, normal oct i8x2, uv f16x2, axis u16, part u8, pad. */
function quantWoodVertex(
  x: number, y: number, z: number, nx: number, ny: number, nz: number,
  u: number, v: number, axis: number, part: number, b: readonly number[]
): Uint8Array {
  const out = new Uint8Array(WOOD_VERTEX_BYTES);
  const dv = new DataView(out.buffer);
  const [qx, qy, qz] = quantPos(x, y, z, b);
  dv.setUint16(0, qx, true); dv.setUint16(2, qy, true); dv.setUint16(4, qz, true);
  const [ox, oy] = octEncode8(nx, ny, nz);
  dv.setInt8(6, ox); dv.setInt8(7, oy);
  dv.setUint16(8, toHalf(u), true); dv.setUint16(10, toHalf(v), true);
  dv.setUint16(12, axis & 0xffff, true);
  out[14] = part & 0xff;
  return out;
}

/** One leaf's 16 B instance record: pos u16x3, quat i8x4, scale u8, rank u8, birth u8, axis u16, pad. */
function quantLeaf(it: ReturnType<typeof unpackLeaves>[number], bounds: readonly number[], maxSize: number, axis: number, q: THREE.Quaternion, m: THREE.Matrix4): Uint8Array {
  const out = new Uint8Array(LEAF_INSTANCE_BYTES);
  const dv = new DataView(out.buffer);
  const [qx, qy, qz] = quantPos(it.p[0]!, it.p[1]!, it.p[2]!, bounds);
  dv.setUint16(0, qx, true); dv.setUint16(2, qy, true); dv.setUint16(4, qz, true);
  m.makeBasis(new THREE.Vector3(...it.u), new THREE.Vector3(...it.axis), new THREE.Vector3(...it.face));
  q.setFromRotationMatrix(m);
  dv.setInt8(6, Math.round(q.x * 127)); dv.setInt8(7, Math.round(q.y * 127));
  dv.setInt8(8, Math.round(q.z * 127)); dv.setInt8(9, Math.round(q.w * 127));
  out[10] = Math.max(0, Math.min(255, Math.round(((it.size ?? 0.15) / maxSize) * 255)));
  out[11] = Math.max(0, Math.min(255, Math.round(it.rank * 255)));
  out[12] = Math.max(0, Math.min(255, Math.round(it.birth * 255)));
  dv.setUint16(13, axis & 0xffff, true);
  return out;
}

/** Quantise the wood, KEEP indices, meshopt-optimise vertex cache + fetch order. */
function quantizeWood(wood: THREE.BufferGeometry, data: ReturnType<typeof buildTreeData>, bounds: PackData['bounds']): {
  verts: Uint8Array; indices: Uint32Array | Uint16Array; index32: boolean; tris: number
} {
  const p = wood.getAttribute('position'), n = wood.getAttribute('normal');
  const uv = wood.getAttribute('uv'), part = wood.getAttribute('aPart');
  const nodeAxis = data.wind.nodeAxis;
  const srcIdx = wood.getIndex();
  // reorderMesh returns [oldVertex -> newVertex remap, uniqueCount] and MUTATES rawIdx in place
  // to the optimised index order. Unique vertices may drop (unused vertices).
  const rawIdx = srcIdx
    ? (srcIdx.array instanceof Uint32Array ? srcIdx.array.slice() : new Uint32Array(Array.from(srcIdx.array)))
    : new Uint32Array(Array.from({ length: p.count }, (_, i) => i));
  const [remap, unique] = MeshoptEncoder.reorderMesh(rawIdx, true, true);
  const verts = new Uint8Array(unique * WOOD_VERTEX_BYTES);
  for (let i = 0; i < p.count; i++) {
    const dst = remap[i]!;
    if (dst >= unique) continue;
    verts.set(quantWoodVertex(
      p.getX(i), p.getY(i), p.getZ(i),
      n ? n.getX(i) : 0, n ? n.getY(i) : 1, n ? n.getZ(i) : 0,
      uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0, nodeAxis?.[i] ?? 0, part ? part.getX(i) : 0, bounds
    ), dst * WOOD_VERTEX_BYTES);
  }
  return {
    verts, indices: unique > 65535 ? new Uint32Array(rawIdx) : new Uint16Array(rawIdx),
    index32: unique > 65535, tris: rawIdx.length / 3
  };
}

/** R3: build a meshopt-simplified L1 wood from the FULL L0 wood.
 *  Simplify to half the triangles, compact the surviving vertices, and re-quantise them with the
 *  SAME 16 B layout so the loader can rebuild L1 with zero new code. Returns the quantised bytes. */
function buildL1Wood(wood: THREE.BufferGeometry, bounds: PackData['bounds'], data: ReturnType<typeof buildTreeData>): {
  verts: Uint8Array; indices: Uint32Array; vertexCount: number; indexCount: number; tris: number; error: number
} {
  const pos = wood.getAttribute('position') as THREE.BufferAttribute;
  const srcIdx = wood.getIndex()!;
  const idx = srcIdx.array instanceof Uint32Array
    ? srcIdx.array.slice() : new Uint32Array(Array.from(srcIdx.array));
  const target = Math.max(6, Math.floor(idx.length / 6) * 3); // half the indices, multiple of 3
  const [simplified, error] = MeshoptSimplifier.simplify(idx, pos.array as Float32Array, 3, target, 0.05);
  // compactMesh returns an OLD->NEW vertex remap (plus the new vertex count), not remapped indices.
  const [remap, unique] = MeshoptSimplifier.compactMesh(simplified);
  const compacted = new Uint32Array(simplified.length);
  for (let i = 0; i < simplified.length; i++) compacted[i] = remap[simplified[i]!]!;
  const newToOld: number[] = new Array(unique).fill(0);
  for (let old = 0; old < remap.length; old++) {
    const n = remap[old]!;
    if (n < unique) newToOld[n] = old;
  }
  const nrm = wood.getAttribute('normal'), uv = wood.getAttribute('uv');
  const part = wood.getAttribute('aPart');
  const nodeAxis = data.wind.nodeAxis;
  const verts = new Uint8Array(unique * WOOD_VERTEX_BYTES);
  for (let c = 0; c < unique; c++) {
    const src = newToOld[c]!;
    verts.set(quantWoodVertex(
      pos.getX(src), pos.getY(src), pos.getZ(src),
      nrm ? nrm.getX(src) : 0, nrm ? nrm.getY(src) : 1, nrm ? nrm.getZ(src) : 0,
      uv ? uv.getX(src) : 0, uv ? uv.getY(src) : 0,
      nodeAxis?.[src] ?? 0, part ? part.getX(src) : 0, bounds
    ), c * WOOD_VERTEX_BYTES);
  }
  return { verts, indices: compacted, vertexCount: unique, indexCount: compacted.length,
    tris: compacted.length / 3, error };
}

/** ALL leaves as Morton-sorted 16 B instance records; L1/L2 are prefixes. */
function buildLeaves(data: ReturnType<typeof buildTreeData>, bounds: PackData['bounds']): {
  bytes: Uint8Array; count: number; l1: number; l2: number
} {
  const items = unpackLeaves(data.leaves);
  const nodeAxis = data.wind.nodeAxis;
  let maxSize = 0.15;
  for (const it of items) if ((it.size ?? 0.15) > maxSize) maxSize = it.size ?? 0.15;
  const q = new THREE.Quaternion(), m = new THREE.Matrix4();
  const order = items.map((_, i) => i).sort((a, b) => mortonKey(items[a]!, bounds) - mortonKey(items[b]!, bounds));
  const bytes = new Uint8Array(order.length * LEAF_INSTANCE_BYTES);
  for (let i = 0; i < order.length; i++) {
    const it = items[order[i]!]!;
    const axis = it.metamer >= 0 ? (nodeAxis?.[it.metamer] ?? 0) : 0;
    bytes.set(quantLeaf(it, bounds, maxSize, axis, q, m), i * LEAF_INSTANCE_BYTES);
  }
  return { bytes, count: order.length, l1: Math.floor(order.length * 0.5), l2: Math.floor(order.length * 0.25) };
}

function mortonKey(it: ReturnType<typeof unpackLeaves>[number], b: readonly number[]): number {
  const [x, y, z] = quantPos(it.p[0]!, it.p[1]!, it.p[2]!, b);
  return morton3((x >> 6) & 0x3ff, (y >> 6) & 0x3ff, (z >> 6) & 0x3ff);
}

/** Build one full oak variant (v3: full L0 + simplified L1 + Morton leaf prefix). */
export async function buildOakPack(seed: number, heightM: number,
  leafDensity = defaultProfile().leafDensity): Promise<{ data: PackData; report: OakBuildReport }> {
  await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  const data = buildTreeData({ ...defaultProfile(), heightM, leafDensity }, seed);
  const o = { ...OAK_SC_V1, trunkRadiusM: data.o.trunkRadiusM, heightM: data.o.heightM };
  // R3/R1: L0 is the FULL ring ladder, not ?wood=low. The low rings/simplification are L1 only.
  const wood = buildSCTubes(data.sc, OAK_SC_TUBES_V1, o, new THREE.Color(0.32, 0.26, 0.2)).geo;
  const items = unpackLeaves(data.leaves);

  wood.computeBoundingBox();
  const bb = wood.boundingBox!.clone();
  for (const it of items) bb.expandByPoint(new THREE.Vector3(it.p[0]!, it.p[1]!, it.p[2]!));
  const bounds: PackData['bounds'] = [bb.min.x, bb.min.y, bb.min.z, bb.max.x, bb.max.y, bb.max.z];

  const w = quantizeWood(wood, data, bounds);
  const l1w = buildL1Wood(wood, bounds, data);
  const l = buildLeaves(data, bounds);
  const encWood = MeshoptEncoder.encodeVertexBuffer(w.verts, w.verts.length / WOOD_VERTEX_BYTES, WOOD_VERTEX_BYTES);
  const encIdx = MeshoptEncoder.encodeIndexBuffer(
    new Uint8Array(w.indices.buffer, w.indices.byteOffset, w.indices.byteLength), w.indices.length, w.indices.BYTES_PER_ELEMENT);
  const encL1Wood = MeshoptEncoder.encodeVertexBuffer(l1w.verts, l1w.verts.length / WOOD_VERTEX_BYTES, WOOD_VERTEX_BYTES);
  const encL1Idx = MeshoptEncoder.encodeIndexBuffer(
    new Uint8Array(l1w.indices.buffer, l1w.indices.byteOffset, l1w.indices.byteLength), l1w.indices.length, 4);
  const encLeaves = MeshoptEncoder.encodeVertexBuffer(l.bytes, l.count, LEAF_INSTANCE_BYTES);
  const gpuBytes = w.verts.length + w.indices.byteLength + l1w.verts.length + l1w.indices.byteLength
    + l.bytes.length + data.wind.rest.byteLength;
  const diskBytes = encWood.length + encIdx.length + encL1Wood.length + encL1Idx.length
    + encLeaves.length + data.wind.rest.byteLength;
  const report: OakBuildReport = {
    seed, heightM: data.o.heightM, genHash: genHashOf(seed, heightM, leafDensity),
    woodVerts: w.verts.length / WOOD_VERTEX_BYTES, woodTris: w.tris,
    l0WoodVerts: w.verts.length / WOOD_VERTEX_BYTES, l0WoodTris: w.tris,
    l1WoodVerts: l1w.vertexCount, l1WoodTris: l1w.tris, l1SimplifyError: +l1w.error.toFixed(5),
    leafCount: l.count, l1Prefix: l.l1, l2Prefix: l.l2, axes: data.wind.count, bounds,
    gpuBytes, diskBytes
  };
  return {
    data: {
      bounds, woodVertices: encWood.slice(), woodVertexCount: w.verts.length / WOOD_VERTEX_BYTES,
      woodIndices: encIdx.slice(), indexCount: w.indices.length, index32: w.index32,
      l1WoodVertices: encL1Wood.slice(), l1WoodVertexCount: l1w.vertexCount,
      l1WoodIndices: encL1Idx.slice(), l1IndexCount: l1w.indices.length, l1Index32: true,
      leaves: encLeaves.slice(), leafCount: l.count, l1Prefix: l.l1, l2Prefix: l.l2, windRest: data.wind.rest,
      encoded: { wood: true, woodIndex: true, leaves: true, l1Wood: true, l1WoodIndex: true }
    },
    report
  };
}

/** Atlas source: wood + ALL leaves at the cheap 2-sample far blade (same object, all leaves). */
/** B1: build the same flat leaf quads the pack decoder + near-mesh reference draw. */
function oakLeafQuads(items: ReturnType<typeof unpackLeaves>): THREE.BufferGeometry {
  let maxSize = 0.15;
  for (const it of items) if ((it.size ?? 0.15) > maxSize) maxSize = it.size ?? 0.15;
  const per = 4, n = items.length;
  const pos = new Float32Array(n * per * 3), nrm = new Float32Array(n * per * 3);
  const uv = new Float32Array(n * per * 2), idx = new Uint32Array(n * 6);
  const c = [-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5];
  for (let i = 0; i < n; i++) {
    const it = items[i]!;
    const size = (it.size ?? 0.15) * 0.15 / maxSize;
    for (let k = 0; k < per; k++) {
      const w = i * per + k, cx = c[k * 2]! * size, cy = c[k * 2 + 1]! * size;
      pos[w * 3] = it.p[0]! + cx * it.u[0]! + cy * it.axis[0]!;
      pos[w * 3 + 1] = it.p[1]! + cx * it.u[1]! + cy * it.axis[1]!;
      pos[w * 3 + 2] = it.p[2]! + cx * it.u[2]! + cy * it.axis[2]!;
      nrm[w * 3] = it.face[0]!; nrm[w * 3 + 1] = it.face[1]!; nrm[w * 3 + 2] = it.face[2]!;
      uv[w * 2] = c[k * 2]! + 0.5; uv[w * 2 + 1] = c[k * 2 + 1]! + 0.5;
    }
    const b = i * per;
    idx.set([b, b + 1, b + 2, b, b + 2, b + 3], i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

/** X5e: bake the atlas from the EXACT L0 geometry the near mesh swaps with: full ring ladder
 *  (OAK_SC_TUBES_V1) and full-detail leaves (tier 0), never the low-LOD proxy. */
export function oakAtlasSource(seed: number, heightM: number): {
  geometry: THREE.BufferGeometry; radius: number; leafTex: THREE.Texture;
  leafColor: THREE.Color; barkColor: THREE.Color;
} {
  const data = buildTreeData({ ...defaultProfile(), heightM }, seed);
  const o = { ...OAK_SC_V1, trunkRadiusM: data.o.trunkRadiusM, heightM: data.o.heightM };
  const wood = buildSCTubes(data.sc, OAK_SC_TUBES_V1, o, new THREE.Color(0.32, 0.26, 0.2)).geo;
  // B1: the near-mesh swaps with PACK leaf quads (decoded from the bin), not a 3D leaf
  // template. Bake the SAME representation so frame alpha matches the L0 silhouette exactly.
  const leaves = oakLeafQuads(unpackLeaves(data.leaves));
  const pos = leaves.getAttribute('position'), nrm = leaves.getAttribute('normal'), uv = leaves.getAttribute('uv');
  const merged = new THREE.BufferGeometry();
  const wp = wood.getAttribute('position'), wn = wood.getAttribute('normal'), wu = wood.getAttribute('uv');
  const wPart = wood.getAttribute('aPart');
  // B1: buildSCTubes returns an INDEXED geometry. The old merge copied raw vertices in storage
  // order and dropped the index buffer, so the bake drew misassembled triangles (trunk missing).
  // Expand the index here so the bake geometry is exactly the L0 mesh the near view swaps with.
  const widx = wood.getIndex();
  const wcount = widx ? widx.count : wp.count;
  const total = wcount + pos.count;
  const P = new Float32Array(total * 3), N = new Float32Array(total * 3), U = new Float32Array(total * 2), PART = new Float32Array(total);
  for (let i = 0; i < wcount; i++) {
    const vi = widx ? widx.getX(i)! : i;
    P[i*3]=wp.getX(vi); P[i*3+1]=wp.getY(vi); P[i*3+2]=wp.getZ(vi);
    N[i*3]=wn.getX(vi); N[i*3+1]=wn.getY(vi); N[i*3+2]=wn.getZ(vi);
    U[i*2]=wu.getX(vi); U[i*2+1]=wu.getY(vi); PART[i]=wPart?wPart.getX(vi):0;
  }
  for (let i = 0; i < pos.count; i++) { const k = wp.count + i; P[k*3]=pos.getX(i); P[k*3+1]=pos.getY(i); P[k*3+2]=pos.getZ(i); N[k*3]=nrm.getX(i); N[k*3+1]=nrm.getY(i); N[k*3+2]=nrm.getZ(i); U[k*2]=uv.getX(i); U[k*2+1]=uv.getY(i); PART[k]=1; }
  merged.setAttribute('position', new THREE.BufferAttribute(P, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  merged.setAttribute('aPart', new THREE.BufferAttribute(PART, 1));
  return {
    geometry: merged,
    radius: Math.max(data.o.heightM * 0.6, 4),
    leafTex: bakeOakLeafTexture(OAK_LAB_LEAF_TEX),
    // Linear leaf albedo, the same space the live leaf shader uses: blade.color is an
    // sRGB triple converted to linear by setRGB(..., SRGBColorSpace) in sotmOakSystem,
    // then multiplied by the summer phenology green. The old (0.28,0.42,0.12) linear
    // triple had G/R ~1 instead of ~3, so a correctly un-premultiplied impostor still
    // painted a grey-olive crown while the mesh it replaces was saturated green.
    leafColor: new THREE.Color(0.125, 0.46, 0.025),
    barkColor: new THREE.Color(0.32, 0.26, 0.2)
  };
}

export function oakMeta(report: OakBuildReport, variant: number, atlasUrl: string, normalUrl: string): Record<string, unknown> {
  return {
    kind: 'oak', variant, kindClass: 'tree', height: report.heightM, bounds: report.bounds,
    lodScale: lodScaleFor(report.heightM), cull: cullFor(report.heightM), texelScale: 1,
    parts: [
      { name: 'L0', vertCount: report.l0WoodVerts, indexCount: report.l0WoodTris * 3, byteOffset: 0, index32: report.l0WoodVerts > 65535 },
      { name: 'L1', vertCount: report.l1WoodVerts, indexCount: report.l1WoodTris * 3, byteOffset: 0, index32: report.l1WoodVerts > 65535 }
    ],
    atlas: { url: atlasUrl, normalUrl, frames: 64, px: 320, grid: 8, format: 'rgba8' },
    wind: { axes: report.axes, url: '' },
    leaves: { count: report.leafCount, l1Prefix: report.l1Prefix, l2Prefix: report.l2Prefix },
    genHash: report.genHash,
    pack: `oak-${variant}.bin`
  };
}
