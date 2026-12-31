/* packLoader.ts - online half of pack v2: fetch, meshopt-decode, rebuild geometries.
 *
 * Purpose: manifest -> meta -> .bin (decodePack), decode the three meshopt buffers, and turn the
 *   quantised wood + leaf instances into THREE geometries. Used by ?packview now, P3/P4 later.
 * Invariants: meshopt decode uses the SAME count/size the encoder wrote; L1/L2 are prefixes of the
 *   leaf array, so no extra buffers are allocated for them.
 * How to change safely: keep in lockstep with packTypes.PACK_VERSION. */
import * as THREE from 'three';
import { MeshoptDecoder } from 'meshoptimizer';
import {
  decodePack, dequantPos, octDecode8, fromHalf, WOOD_VERTEX_BYTES, LEAF_INSTANCE_BYTES,
  type PackMeta
} from './packTypes';

export interface LoadedPack {
  meta: PackMeta;
  /** indexed wood geometry: position/normal/uv/aPart/aAxis */
  wood: THREE.BufferGeometry;
  /** R3: meshopt-simplified L1 wood (same attribute layout as wood) */
  l1Wood?: THREE.BufferGeometry;
  /** one 16 B record per leaf, decoded to floats (pos, quat, scale, rank, birth, axis) */
  leaves: { pos: Float32Array; quat: Float32Array; data: Float32Array; count: number };
  albedo: THREE.Texture;
  /** Crown depth + leaf flag atlas (stand-material bake only) */
  aux?: THREE.Texture;
  /** DIAGNOSTIC: the mesh's lit colour atlas (meta.atlas.litUrl) */
  lit?: THREE.Texture;
  normal: THREE.Texture;
}

/** Decode one pack and rebuild the wood geometry + leaf instance attributes. */
export async function decodePackGeometry(buf: ArrayBuffer): Promise<{
  wood: THREE.BufferGeometry;
  l1Wood?: THREE.BufferGeometry | undefined;
  leaves: LoadedPack['leaves'];
  l1Prefix: number; l2Prefix: number;
}> {
  await MeshoptDecoder.ready;
  const d = decodePack(buf);
  const woodCount = d.woodVertexCount;
  const leafCount = d.leafCount;
  const leafBytes = d.encoded.leaves ? new Uint8Array(leafCount * LEAF_INSTANCE_BYTES) : d.leaves;
  if (d.encoded.leaves) MeshoptDecoder.decodeVertexBuffer(leafBytes, leafCount, LEAF_INSTANCE_BYTES, d.leaves);

  const buildWood = (vBytes: Uint8Array, iBytes: Uint8Array, vCount: number, iCount: number,
    is32: boolean, encV: boolean, encI: boolean): THREE.BufferGeometry => {
    const v = encV ? new Uint8Array(vCount * WOOD_VERTEX_BYTES) : vBytes;
    const ixB = encI ? new Uint8Array(iCount * (is32 ? 4 : 2)) : iBytes;
    if (encV) MeshoptDecoder.decodeVertexBuffer(v, vCount, WOOD_VERTEX_BYTES, vBytes);
    if (encI) MeshoptDecoder.decodeIndexBuffer(ixB, iCount, is32 ? 4 : 2, iBytes);
    const dv2 = new DataView(v.buffer, v.byteOffset, v.byteLength);
    const pos = new Float32Array(vCount * 3), nrm = new Float32Array(vCount * 3);
    const uv = new Float32Array(vCount * 2), part = new Float32Array(vCount), axis = new Float32Array(vCount);
    for (let i = 0; i < vCount; i++) {
      const o = i * WOOD_VERTEX_BYTES;
      const [x, y, z] = dequantPos(dv2.getUint16(o, true), dv2.getUint16(o + 2, true), dv2.getUint16(o + 4, true), d.bounds);
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
      const [nx, ny, nz] = octDecode8(dv2.getInt8(o + 6), dv2.getInt8(o + 7));
      nrm[i * 3] = nx; nrm[i * 3 + 1] = ny; nrm[i * 3 + 2] = nz;
      uv[i * 2] = fromHalf(dv2.getUint16(o + 8, true)); uv[i * 2 + 1] = fromHalf(dv2.getUint16(o + 10, true));
      axis[i] = dv2.getUint16(o + 12, true);
      part[i] = v[o + 14]!;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
    geo.setAttribute('aAxis', new THREE.BufferAttribute(axis, 1));
    const idx = is32 ? new Uint32Array(ixB.buffer, ixB.byteOffset, ixB.length / 4)
                     : new Uint16Array(ixB.buffer, ixB.byteOffset, ixB.length / 2);
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    return geo;
  };
  const wood = buildWood(d.woodVertices, d.woodIndices, woodCount, d.indexCount,
    d.index32, !!d.encoded.wood, !!d.encoded.woodIndex);
  const l1Wood = d.l1WoodVertexCount > 0
    ? buildWood(d.l1WoodVertices, d.l1WoodIndices, d.l1WoodVertexCount, d.l1IndexCount,
        d.l1Index32, !!d.encoded.l1Wood, !!d.encoded.l1WoodIndex)
    : undefined;

  const ldv = new DataView(leafBytes.buffer, leafBytes.byteOffset, leafBytes.byteLength);
  const lpos = new Float32Array(leafCount * 3), lquat = new Float32Array(leafCount * 4);
  const ldata = new Float32Array(leafCount * 4);
  for (let i = 0; i < leafCount; i++) {
    const o = i * LEAF_INSTANCE_BYTES;
    const [x, y, z] = dequantPos(ldv.getUint16(o, true), ldv.getUint16(o + 2, true), ldv.getUint16(o + 4, true), d.bounds);
    lpos[i * 3] = x; lpos[i * 3 + 1] = y; lpos[i * 3 + 2] = z;
    lquat[i * 4] = ldv.getInt8(o + 6) / 127; lquat[i * 4 + 1] = ldv.getInt8(o + 7) / 127;
    lquat[i * 4 + 2] = ldv.getInt8(o + 8) / 127; lquat[i * 4 + 3] = ldv.getInt8(o + 9) / 127;
    ldata[i * 4] = leafBytes[o + 10]! / 255; // scale
    ldata[i * 4 + 1] = leafBytes[o + 11]! / 255; // rank
    ldata[i * 4 + 2] = leafBytes[o + 12]! / 255; // birth
    ldata[i * 4 + 3] = ldv.getUint16(o + 13, true); // axis
  }
  return { wood, l1Wood, leaves: { pos: lpos, quat: lquat, data: ldata, count: leafCount }, l1Prefix: d.l1Prefix, l2Prefix: d.l2Prefix };
}

const json = async (url: string): Promise<unknown> => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
};

/** The pack kind from the manifest, so callers need no species word in their source
 * (catalog data owns names; see docs/SCALE_ARCHITECTURE.md 4.4). */
export async function loadManifestKind(base: string): Promise<string> {
  const m = await json(`${base.replace(/\/$/, '')}/manifest.json`) as {
    packs?: ReadonlyArray<{ url?: string }>
  };
  // The mixed manifest's `kind` is "mixed", not the file prefix. Derive the prefix
  // from its first entry so callers stay free of hard-coded species names.
  const first = m.packs?.[0]?.url;
  if (!first) throw new Error('pack manifest has no packs');
  const prefix = first.replace(/-\d+\.meta\.json$/, '');
  if (!prefix) throw new Error('pack manifest has no usable prefix');
  return prefix;
}

export async function loadPack(base: string, kind: string, variant: number): Promise<LoadedPack> {
  const prefix = `${base.replace(/\/$/, '')}/${kind}-${variant}`;
  const meta = await json(`${prefix}.meta.json`) as PackMeta;
  console.info('[packview] meta ok', meta.leaves?.count);
  const res = await fetch(`${prefix}.bin`);
  if (!res.ok) throw new Error(`${prefix}.bin: HTTP ${res.status}`);
  const bin = await res.arrayBuffer();
  console.info('[packview] bin ok', bin.byteLength);
  const decoded = await decodePackGeometry(bin);
  console.info('[packview] decoded', decoded.leaves.count);
  void decoded.l1Prefix; void decoded.l2Prefix;
  return {
    meta,
    wood: decoded.wood,
    leaves: decoded.leaves,
    albedo: new THREE.TextureLoader().load(`${base.replace(/\/$/, '')}/${meta.atlas.url}`),
    normal: new THREE.TextureLoader().load(`${base.replace(/\/$/, '')}/${meta.atlas.normalUrl}`),
    ...(meta.atlas.auxUrl ? { aux: new THREE.TextureLoader().load(`${base.replace(/\/$/, '')}/${meta.atlas.auxUrl}`) } : {}),
    ...(meta.atlas.litUrl ? { lit: new THREE.TextureLoader().load(`${base.replace(/\/$/, '')}/${meta.atlas.litUrl}`) } : {})
  };
}
