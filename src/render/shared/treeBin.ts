/* treeBin.ts - byte-exact TLV codec for TreeData static files (FW3).
 * Purpose: a cold browser profile rebuilds a 12 m SOTM oak in the worker (~6 s).
 * Shipping the SAME TreeData as a static file lets the loader fetch + parse it
 * in < 1 s. This codec is the single source of the file format, shared by the
 * Node bake tool and the browser loader.
 * Inputs: a TreeData object (or a file ArrayBuffer). Outputs: ArrayBuffer / TreeData.
 * Invariants: no lossy conversion - every number is f64, every typed array keeps
 * its element type, and object key order is preserved, so encode(decode(encode(d)))
 * is byte-identical. A format change bumps MAGIC/BUILD_VERSION together.
 * How to change safely: update the unit test and RE-BAKE every public/trees/*.bin. */
import { BUILD_VERSION, type TreeData } from './buildData';

const MAGIC = 0x53545244; // 'STRD'
const T_NUM = 1, T_STR = 2, T_TYPED = 3, T_OBJ = 4, T_BOOL = 5, T_NULL = 6, T_LIST = 7;
const TYPES = [Float32Array, Float64Array, Int8Array, Uint8Array, Uint8ClampedArray,
  Int16Array, Uint16Array, Int32Array, Uint32Array];

class Writer {
  private buf = new ArrayBuffer(256);
  private view = new DataView(this.buf);
  pos = 0;
  private ensure(n: number): void {
    if (this.pos + n <= this.buf.byteLength) return;
    const next = new ArrayBuffer(Math.max(this.buf.byteLength * 2, this.pos + n));
    new Uint8Array(next).set(new Uint8Array(this.buf));
    this.buf = next; this.view = new DataView(next);
  }
  u8(v: number): void { this.ensure(1); this.view.setUint8(this.pos++, v); }
  u32(v: number): void { this.ensure(4); this.view.setUint32(this.pos, v, true); this.pos += 4; }
  f64(v: number): void { this.ensure(8); this.view.setFloat64(this.pos, v, true); this.pos += 8; }
  bytes(b: Uint8Array): void { this.ensure(b.length); new Uint8Array(this.buf, this.pos).set(b); this.pos += b.length; }
  str(s: string): void { const b = new TextEncoder().encode(s); this.u32(b.length); this.bytes(b); }
  done(): ArrayBuffer { return this.buf.slice(0, this.pos); }
}

class Reader {
  private view: DataView;
  pos = 0;
  constructor(private readonly buf: ArrayBuffer) { this.view = new DataView(buf); }
  u8(): number { return this.view.getUint8(this.pos++); }
  u32(): number { const v = this.view.getUint32(this.pos, true); this.pos += 4; return v; }
  f64(): number { const v = this.view.getFloat64(this.pos, true); this.pos += 8; return v; }
  bytes(n: number): Uint8Array { const b = new Uint8Array(this.buf, this.pos, n); this.pos += n; return b; }
  str(): string { return new TextDecoder().decode(this.bytes(this.u32())); }
}

function put(w: Writer, v: unknown): void {
  if (typeof v === 'number') { w.u8(T_NUM); w.f64(v); return; }
  if (typeof v === 'boolean') { w.u8(T_BOOL); w.u8(v ? 1 : 0); return; }
  if (v === null || v === undefined) { w.u8(T_NULL); return; }
  if (typeof v === 'string') { w.u8(T_STR); w.str(v); return; }
  if (ArrayBuffer.isView(v)) {
    const id = TYPES.findIndex((t) => v instanceof t);
    if (id < 0) throw new Error(`treeBin: unsupported typed array ${v.constructor.name}`);
    const a = v as unknown as { length: number; byteLength: number; byteOffset: number; buffer: ArrayBuffer };
    w.u8(T_TYPED); w.u8(id); w.u32(a.length);
    while (w.pos % 4 !== 0) w.u8(0); // align so decode can make zero-copy views
    w.bytes(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    return;
  }
  if (Array.isArray(v)) { w.u8(T_LIST); w.u32(v.length); for (const x of v) put(w, x); return; }
  if (typeof v === 'object') {
    w.u8(T_OBJ); w.u32(Object.keys(v).length);
    for (const [k, x] of Object.entries(v)) { w.str(k); put(w, x); }
    return;
  }
  throw new Error(`treeBin: unsupported value ${typeof v}`);
}

function get(r: Reader): unknown {
  const tag = r.u8();
  if (tag === T_NUM) return r.f64();
  if (tag === T_BOOL) return r.u8() !== 0;
  if (tag === T_NULL) return null;
  if (tag === T_STR) return r.str();
  if (tag === T_TYPED) {
    const Ctor = TYPES[r.u8()]!; const n = r.u32();
    while (r.pos % 4 !== 0) r.u8(); // match the writer's alignment padding
    const b = r.bytes(n * Ctor.BYTES_PER_ELEMENT);
    return new Ctor(b.buffer as ArrayBuffer, b.byteOffset, n);
  }
  if (tag === T_LIST) { const n = r.u32(); return Array.from({ length: n }, () => get(r)); }
  if (tag === T_OBJ) {
    const n = r.u32(), out: Record<string, unknown> = {};
    for (let i = 0; i < n; i++) { const k = r.str(); out[k] = get(r); }
    return out;
  }
  throw new Error(`treeBin: bad tag ${tag}`);
}

/** URL-safe static file name for a (profile key, seed). The profile key itself
 * holds `|` and spaces, which cannot go in a URL; FNV-1a makes a short stable id. */
export function treeFileName(key: string, seed: number): string {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return `sotm_${(h >>> 0).toString(16)}_${seed}.bin`;
}

/** Serialize one TreeData. Key/version are in the file so the loader can reject a stale bake. */
export function encodeTreeData(data: TreeData): ArrayBuffer {
  const w = new Writer();
  w.u32(MAGIC); w.u32(BUILD_VERSION); w.u32(0); // reserved header word
  put(w, data);
  return w.done();
}

/** Parse a static TreeData file; returns null on a bad magic/version (caller falls back). */
export function decodeTreeData(buf: ArrayBuffer): TreeData | null {
  try {
    const r = new Reader(buf);
    if (r.u32() !== MAGIC || r.u32() !== BUILD_VERSION || r.u32() !== 0) return null;
    const data = get(r) as TreeData;
    if (data.v !== BUILD_VERSION || typeof data.key !== 'string' || !data.leaves) return null;
    return data;
  } catch { return null; }
}
