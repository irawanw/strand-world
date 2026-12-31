/* mtree.ts - P0: byte-exact reader/writer for SmartImposter's .mtree v2 (asset.rs).
 * Purpose: a round-trippable, dependency-free representation of the plant pack SI loads.
 * Inputs: a MtreePack (unique meshes + trees whose parts carry a 3x4 column-major transform).
 * Outputs: writeMtree() -> Uint8Array; readMtree() -> MtreePack.
 * Invariants: little-endian everywhere; version 2 writes per-vertex UVs (v1 wrote zeros);
 *   materials are padded to a multiple of 4 in the FILE but exposed unpadded in memory;
 *   the xform is stored ROW-major (m[row*4+col]), matching Affine3A::from_cols(m[0],m[4],
 *   m[8]), ... in asset.rs L110-115: m[3],m[7],m[11] are the translation. How to change safely:
 *   compare a written+read pack field by field in mtree.test.ts; never reorder the sections.
 */
export interface MtreeMesh {
  name: string;
  /** xyz per vertex. */
  positions: Float32Array;
  normals: Float32Array;
  /** uv per vertex, image space with a TOP-LEFT origin (asset.rs L10). */
  uvs: Float32Array;
  /** 3 indices per triangle. */
  indices: Uint32Array;
  /** 1 byte per triangle (0 = bark, 1 = leaf in SI); unpadded in memory. */
  materials: Uint8Array;
}
/** 3x4 ROW-major affine: local -> plant space. Translation = xform[3,7,11]. */
export interface MtreePart { mesh: number; xform: Float32Array }
export interface MtreeTree { name: string; bmin: [number, number, number]; bmax: [number, number, number]; parts: MtreePart[] }
export interface MtreePack { meshes: MtreeMesh[]; trees: MtreeTree[] }

const MAGIC = 0x4552544d; // "MTRE" little-endian

class R {
  p = 0;
  constructor(readonly d: Uint8Array) {}
  private view(o: number, n: number): DataView {
    if (o + n > this.d.length) throw new Error('mtree: truncated file');
    return new DataView(this.d.buffer, this.d.byteOffset + o, n);
  }
  u32(): number { const v = this.view(this.p, 4).getUint32(0, true); this.p += 4; return v; }
  f32(): number { const v = this.view(this.p, 4).getFloat32(0, true); this.p += 4; return v; }
  f32s(n: number): Float32Array { const o = this.p, v = new Float32Array(n); for (let i = 0; i < n; i++) v[i] = this.f32(); void o; return v; }
  u32s(n: number): Uint32Array { const v = new Uint32Array(n); for (let i = 0; i < n; i++) v[i] = this.u32(); return v; }
  bytes(n: number): Uint8Array {
    if (this.p + n > this.d.length) throw new Error('mtree: truncated file');
    const v = this.d.slice(this.p, this.p + n); this.p += n; return v;
  }
  string(): string { return new TextDecoder().decode(this.bytes(this.u32())); }
}

/** Serialise a pack to the format asset.rs::load accepts (version 2). */
export function writeMtree(pack: MtreePack, version: 1 | 2 = 2): Uint8Array {
  // Preallocate ONE buffer. The old W chunked one ArrayBuffer per float, which made a
  // full 25 m crown (~4 M triangles) take minutes in a browser tab; a full forest oak
  // bake needs that crown, not a thinned LOD bucket.
  const enc = new TextEncoder();
  const names = [...pack.meshes.map((m) => m.name), ...pack.trees.map((t) => t.name)].map((s) => enc.encode(s));
  let size = 12;
  pack.meshes.forEach((m, i) => {
    const v = m.positions.length / 3, t = m.indices.length / 3;
    if (m.normals.length !== v * 3 || m.uvs.length !== v * 2 || m.materials.length !== t)
      throw new Error(`mtree: mesh ${m.name} has inconsistent attribute lengths`);
    size += 4 + names[i]!.length + 8 + v * (version >= 2 ? 32 : 24) + t * 12 + Math.ceil(t / 4) * 4;
  });
  size += 4;
  pack.trees.forEach((t, i) => {
    size += 4 + names[pack.meshes.length + i]!.length + 28 + t.parts.length * 52;
    for (const part of t.parts) if (part.xform.length !== 12)
      throw new Error(`mtree: ${t.name} part xform must be 12 floats`);
  });
  const out = new Uint8Array(size), dv = new DataView(out.buffer);
  let p = 0;
  const u32 = (v: number): void => { dv.setUint32(p, v >>> 0, true); p += 4; };
  const str = (b: Uint8Array): void => { u32(b.length); out.set(b, p); p += b.length; };
  const f32s = (a: ArrayLike<number>): void => {
    for (let i = 0; i < a.length; i++) { dv.setFloat32(p, a[i]!, true); p += 4; }
  };
  u32(MAGIC); u32(version); u32(pack.meshes.length);
  pack.meshes.forEach((m, i) => {
    const v = m.positions.length / 3, t = m.indices.length / 3;
    str(names[i]!); u32(v); u32(t);
    f32s(m.positions); f32s(m.normals);
    if (version >= 2) f32s(m.uvs);
    for (let k = 0; k < m.indices.length; k++) { u32(m.indices[k]!); }
    out.set(m.materials, p); p += m.materials.length;
    const pad = (4 - m.materials.length % 4) % 4;
    if (pad) { out.fill(0, p, p + pad); p += pad; }
  });
  u32(pack.trees.length);
  pack.trees.forEach((t, i) => {
    str(names[pack.meshes.length + i]!);
    f32s(t.bmin); f32s(t.bmax); u32(t.parts.length);
    for (const part of t.parts) { u32(part.mesh); f32s(part.xform); }
  });
  if (p !== size) throw new Error(`mtree: wrote ${p} of ${size} bytes`);
  return out;
}

/** Parse a .mtree (v1 or v2). A v1 file gets zero UVs, exactly like asset.rs L94. */
export function readMtree(data: Uint8Array): MtreePack {
  const r = new R(data);
  if (r.u32() !== MAGIC) throw new Error('mtree: not an .mtree file');
  const version = r.u32();
  if (version !== 1 && version !== 2) throw new Error(`mtree: unsupported version ${version}`);
  const nm = r.u32(), meshes: MtreeMesh[] = [];
  for (let i = 0; i < nm; i++) {
    const name = r.string(), v = r.u32(), t = r.u32();
    const positions = r.f32s(v * 3), normals = r.f32s(v * 3);
    const uvs = version >= 2 ? r.f32s(v * 2) : new Float32Array(v * 2);
    const indices = r.u32s(t * 3);
    const materials = r.bytes(Math.ceil(t / 4) * 4).slice(0, t);
    meshes.push({ name, positions, normals, uvs, indices, materials });
  }
  const nt = r.u32(), trees: MtreeTree[] = [];
  for (let i = 0; i < nt; i++) {
    const name = r.string(), b = r.f32s(6), np = r.u32(), parts: MtreePart[] = [];
    for (let j = 0; j < np; j++) parts.push({ mesh: r.u32(), xform: r.f32s(12) });
    trees.push({ name, bmin: [b[0]!, b[1]!, b[2]!], bmax: [b[3]!, b[4]!, b[5]!], parts });
  }
  if (r.p !== data.length) throw new Error(`mtree: ${data.length - r.p} trailing bytes`);
  return { meshes, trees };
}
