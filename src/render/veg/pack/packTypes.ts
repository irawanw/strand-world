/* packTypes.ts - STRAND plant pack v2 (planner C2-fix 13:20). One fixed variant = JSON meta + one
 * binary. The v1 format was REJECTED: it de-indexed the wood (~6x duplication) and expanded leaves
 * into merged triangles, giving 22-79 MB packs and a sparse silhouette after thinning.
 *
 * v2 keeps the FULL generated object:
 * - WOOD: indexed, quantised to 16 B/vertex (pos 3*u16 relative to bounds, oct normal 2*i8,
 *   uv 2*f16, wind axis u16, part u8, pad u8), meshopt vertex-cache/fetch optimised.
 * - LEAVES: ALL leaves (stride 1) as 16 B INSTANCE records (pos 3*u16 relative to bounds,
 *   quat 4*i8 snorm, scale u8, rank u8, birth u8, axis u16, pad u8), in MORTON order so the
 *   L1/L2 LODs are a PREFIX. Drawn via the existing LEAF_INSTANCED path, not expanded triangles.
 * - ON DISK: meshopt encodeVertexBuffer / encodeIndexBuffer; the server adds gzip.
 *
 * Invariants: encode(decode(bytes)) is byte-identical; decode throws on bad magic/version/length.
 *   The atlas is baked from this same full object (MATCH RULE 1).
 * How to change safely: bump PACK_VERSION; the loader must understand every version it accepts. */
/** 'SPK2' little-endian. */
export const PACK_MAGIC = 0x324b5053;
/** v3 (R3): adds an embedded, meshopt-simplified L1 wood alongside full L0 (+ Morton leaf prefix). */
export const PACK_VERSION = 3;
export const WOOD_VERTEX_BYTES = 16;
export const LEAF_INSTANCE_BYTES = 16;
export const AXIS_TEXELS = 12;
export const AXIS_BYTES = AXIS_TEXELS * 4;
export const HEADER_BYTES = 96;

export type KindClass = 'tree' | 'shrub' | 'plant' | 'grass' | 'flower';

export interface PackPart {
  name: 'L0' | 'L1';
  vertCount: number;
  indexCount: number;
  byteOffset: number;
  index32: boolean;
}

export interface PackMeta {
  kind: string;
  variant: number;
  kindClass: KindClass;
  height: number;
  /** Bake-sphere radius used to frame each hemi-oct cell and encode depth (dot(f,p)/R).
   *  Optional for legacy tree packs (fall back to height*0.6); patches publish it. */
  radius?: number;
  bounds: [number, number, number, number, number, number];
  lodScale: number;
  cull: number;
  texelScale: number;
  parts: PackPart[];
  atlas: { url: string; normalUrl: string; frames: number; px: number; grid: number; format: 'rgba8' | 'bc7';
    /** Stand-material bake: r = crown depth (shadeTree vDepth), g = leaf flag, premultiplied by coverage */
    auxUrl?: string;
    /** 'vec3': normal.rgb = averaged shading normal * 0.5 + 0.5 and aux.b = frame depth (stand bake,
     *  read only by impostorBlendTsl); absent = oct normal.rg + depth in normal.b (older packs). */
    normalEnc?: 'vec3';
    /** DIAGNOSTIC bake (?bakeLit=1): the mesh's own lit colour x 0.5, premultiplied by coverage */
    litUrl?: string };
  wind: { axes: number; url: string };
  leaves: { count: number; l1Prefix: number; l2Prefix: number };
  genHash: string;
  pack: string;
}

/** The raw content of a pack v2: quantised wood, leaf instance records, wind table. */
export interface PackData {
  bounds: [number, number, number, number, number, number];
  /** WOOD_VERTEX_BYTES per vertex (meshopt-encoded when encoded.wood) */
  woodVertices: Uint8Array;
  /** decoded vertex count (encoded byte length is NOT count*stride) */
  woodVertexCount: number;
  /** raw index bytes (meshopt-encoded when encoded.woodIndex); width is index32 */
  woodIndices: Uint8Array;
  /** number of indices (not bytes) */
  indexCount: number;
  /** LEAF_INSTANCE_BYTES per leaf, Morton sorted */
  leaves: Uint8Array;
  /** decoded leaf count */
  leafCount: number;
  /** original index width (the encoded index buffer does not carry it) */
  index32: boolean;
  /** leaf-count prefixes for the L1 / L2 shape tiers */
  l1Prefix: number;
  l2Prefix: number;
  /** Step-C WindAxes.rest: axisCount * 12 f32 */
  windRest: Float32Array;
  /** R3 L1 wood: meshopt-simplified copy of L0 (fewer tris), quantised + indexed like L0.
   *  Empty for patch kinds (grass/flower/bush) which have no wood. */
  l1WoodVertices: Uint8Array;
  l1WoodVertexCount: number;
  l1WoodIndices: Uint8Array;
  l1IndexCount: number;
  l1Index32: boolean;
  /** per-section meshopt encoding flags (1 = encoded) */
  encoded: { wood: boolean; woodIndex: boolean; leaves: boolean; l1Wood?: boolean; l1WoodIndex?: boolean };
}

/* ---- quantisation helpers ------------------------------------------------------------------- */

/** World position -> u16 in [0,65535] over bounds (per axis). */
export function quantPos(x: number, y: number, z: number, b: readonly number[]): [number, number, number] {
  const q = (v: number, lo: number, hi: number): number =>
    Math.max(0, Math.min(65535, Math.round(((v - lo) / Math.max(1e-6, hi - lo)) * 65535)));
  return [q(x, b[0]!, b[3]!), q(y, b[1]!, b[4]!), q(z, b[2]!, b[5]!)];
}

export function dequantPos(qx: number, qy: number, qz: number, b: readonly number[]): [number, number, number] {
  return [
    b[0]! + (qx / 65535) * (b[3]! - b[0]!),
    b[1]! + (qy / 65535) * (b[4]! - b[1]!),
    b[2]! + (qz / 65535) * (b[5]! - b[2]!)
  ];
}

/** Unit normal -> octahedral in [-1,1]^2, packed to 2 x i8. */
export function octEncode8(x: number, y: number, z: number): [number, number] {
  const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let ox = x / s, oy = y / s;
  if (z < 0) {
    const nx = 1 - Math.abs(oy), ny = 1 - Math.abs(ox);
    ox = x < 0 ? -nx : nx; oy = y < 0 ? -ny : ny;
  }
  return [Math.round(ox * 127), Math.round(oy * 127)];
}

export function octDecode8(ox: number, oy: number): [number, number, number] {
  let x = ox / 127, y = oy / 127;
  const z = 1 - Math.abs(x) - Math.abs(y);
  if (z < 0) {
    const px = x < 0 ? -(1 - Math.abs(y)) : 1 - Math.abs(y);
    const py = y < 0 ? -(1 - Math.abs(x)) : 1 - Math.abs(x);
    x = px; y = py;
  }
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

export function toHalf(v: number): number {
  const f = new Float32Array(1), u = new Uint32Array(f.buffer);
  f[0] = v;
  const x = u[0]!;
  const sign = (x >>> 16) & 0x8000, exp = ((x >>> 23) & 0xff) - 127 + 15;
  if (exp <= 0) return sign;
  if (exp >= 31) return sign | 0x7c00;
  return sign | (exp << 10) | ((x & 0x7fffff) >>> 13);
}

export function fromHalf(h: number): number {
  const f = new Float32Array(1), u = new Uint32Array(f.buffer);
  const sign = (h & 0x8000) ? 0x80000000 : 0;
  const exp = (h >>> 10) & 0x1f, mant = h & 0x3ff;
  if (exp === 0) u[0] = sign | (mant << 13);
  else if (exp === 31) u[0] = sign | 0x7f800000 | (mant << 13);
  else u[0] = sign | ((exp - 15 + 127) << 23) | (mant << 13);
  return f[0]!;
}

/* ---- binary header (96 B) ------------------------------------------------------------------ */
/* 0 magic | 4 version | 8..31 bounds 6*f32 | 32 woodVert | 36 woodIdx | 40 leafCount
 * | 44 l1Prefix | 48 l2Prefix | 52 windCount | 56 idx32 u8 | 57 encWood | 58 encWoodIdx
 * | 59 encLeaves | 60 woodIdxBytes | 64 woodBytes | 68 leafBytes
 * | 72 l1WoodVert | 76 l1WoodIdx | 80 l1WoodIdxBytes | 84 l1WoodBytes
 * | 88 l1Idx32 u8 | 89 encL1Wood | 90 encL1WoodIdx | 91..95 pad */

export function encodePack(d: PackData): ArrayBuffer {
  const total = HEADER_BYTES + d.woodVertices.length + d.woodIndices.byteLength
    + d.l1WoodVertices.length + d.l1WoodIndices.byteLength
    + d.leaves.length + d.windRest.byteLength;
  const buf = new ArrayBuffer(total);
  const dv = new DataView(buf), b = new Uint8Array(buf);
  dv.setUint32(0, PACK_MAGIC, true);
  dv.setUint32(4, PACK_VERSION, true);
  for (let i = 0; i < 6; i++) dv.setFloat32(8 + i * 4, d.bounds[i]!, true);
  dv.setUint32(32, d.woodVertexCount, true);
  dv.setUint32(36, d.indexCount, true);
  dv.setUint32(40, d.leafCount, true);
  dv.setUint32(44, d.l1Prefix, true);
  dv.setUint32(48, d.l2Prefix, true);
  dv.setUint32(52, d.windRest.length / AXIS_TEXELS, true);
  dv.setUint8(56, d.index32 ? 1 : 0);
  dv.setUint8(57, d.encoded.wood ? 1 : 0);
  dv.setUint8(58, d.encoded.woodIndex ? 1 : 0);
  dv.setUint8(59, d.encoded.leaves ? 1 : 0);
  dv.setUint32(60, d.woodIndices.byteLength, true);
  dv.setUint32(64, d.woodVertices.byteLength, true);
  dv.setUint32(68, d.leaves.byteLength, true);
  dv.setUint32(72, d.l1WoodVertexCount, true);
  dv.setUint32(76, d.l1IndexCount, true);
  dv.setUint32(80, d.l1WoodIndices.byteLength, true);
  dv.setUint32(84, d.l1WoodVertices.byteLength, true);
  dv.setUint8(88, d.l1Index32 ? 1 : 0);
  dv.setUint8(89, d.encoded.l1Wood ? 1 : 0);
  dv.setUint8(90, d.encoded.l1WoodIndex ? 1 : 0);
  let o = HEADER_BYTES;
  const put = (src: Uint8Array): void => { b.set(src, o); o += src.length; };
  put(d.woodVertices);
  put(new Uint8Array(d.woodIndices.buffer, d.woodIndices.byteOffset, d.woodIndices.byteLength));
  put(d.l1WoodVertices);
  put(new Uint8Array(d.l1WoodIndices.buffer, d.l1WoodIndices.byteOffset, d.l1WoodIndices.byteLength));
  put(d.leaves);
  put(new Uint8Array(d.windRest.buffer, d.windRest.byteOffset, d.windRest.byteLength));
  if (o !== total) throw new Error('pack size mismatch');
  return buf;
}

export function decodePack(buf: ArrayBuffer): PackData {
  const dv = new DataView(buf), b = new Uint8Array(buf);
  if (buf.byteLength < HEADER_BYTES) throw new Error('pack too short');
  if (dv.getUint32(0, true) !== PACK_MAGIC) throw new Error('bad pack magic');
  if (dv.getUint32(4, true) !== PACK_VERSION) throw new Error('unsupported pack version');
  const bounds = [0, 1, 2, 3, 4, 5].map((i) => dv.getFloat32(8 + i * 4, true)) as PackData['bounds'];
  const woodVert = dv.getUint32(32, true), woodIdx = dv.getUint32(36, true);
  const leafCount = dv.getUint32(40, true), l1Prefix = dv.getUint32(44, true), l2Prefix = dv.getUint32(48, true);
  const windCount = dv.getUint32(52, true);
  const index32 = dv.getUint8(56) === 1;
  const encoded: PackData['encoded'] = {
    wood: dv.getUint8(57) === 1, woodIndex: dv.getUint8(58) === 1, leaves: dv.getUint8(59) === 1,
    l1Wood: dv.getUint8(89) === 1, l1WoodIndex: dv.getUint8(90) === 1
  };
  let o = HEADER_BYTES;
  const woodBytes = dv.getUint32(64, true), leafBytes = dv.getUint32(68, true);
  const l1WoodVert = dv.getUint32(72, true), l1WoodIdx = dv.getUint32(76, true);
  const l1WoodBytes = dv.getUint32(84, true), l1IdxBytes = dv.getUint32(80, true);
  const l1Index32 = dv.getUint8(88) === 1;
  const woodVertices = b.slice(o, o + woodBytes); o += woodVertices.length;
  const idxByteLength = dv.getUint32(60, true);
  const woodIndices = b.slice(o, o + idxByteLength); o += woodIndices.length;
  const l1WoodVertices = b.slice(o, o + l1WoodBytes); o += l1WoodVertices.length;
  const l1WoodIndices = b.slice(o, o + l1IdxBytes); o += l1WoodIndices.length;
  const leaves = b.slice(o, o + leafBytes); o += leaves.length;
  const windRest = new Float32Array(b.slice(o, o + windCount * AXIS_BYTES).buffer); o += windCount * AXIS_BYTES;
  if (o !== buf.byteLength) throw new Error('trailing pack bytes');
  return { bounds, woodVertices, woodVertexCount: woodVert, woodIndices, indexCount: woodIdx, index32,
    l1WoodVertices, l1WoodVertexCount: l1WoodVert, l1WoodIndices, l1IndexCount: l1WoodIdx, l1Index32,
    leaves, leafCount, l1Prefix, l2Prefix, windRest, encoded };
}

/** Morton (Z-order) code of a 10-bit quantised position, interleaved x/y/z bits. */
export function morton3(x: number, y: number, z: number): number {
  const spread = (v: number): number => {
    v &= 0x3ff;
    v = (v | (v << 16)) & 0x030000ff;
    v = (v | (v << 8)) & 0x0300f00f;
    v = (v | (v << 4)) & 0x030c30c3;
    v = (v | (v << 2)) & 0x09249249;
    return v;
  };
  return spread(x) | (spread(y) << 1) | (spread(z) << 2);
}

export function lodScaleFor(height: number): number {
  return Math.max(0.25, Math.min(1.2, height / 16));
}

export function cullFor(height: number): number {
  return height < 2 ? 120 + 60 * height : height < 6 ? 450 : 0;
}
