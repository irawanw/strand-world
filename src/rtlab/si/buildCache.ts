/* buildCache.ts - persistent cache for deterministic load-time builds (user 11-21 21:50:
 * "make initial load faster"). The hero BLAS (buildBvhSah per mesh, ~12.7 s) and the wood LOD
 * (buildWoodLod, ~20.4 s) are pure functions of the mesh data, so their outputs are stored once and
 * reloaded on every later page load.
 * Lookup order per key: 1) static file `sicache/<key>.bin` next to the page (pre-generated, makes the
 *   FIRST load fast for every browser incl. headless benches), 2) IndexedDB 'si-build-cache' (this
 *   browser built it before), 3) miss -> the caller builds, then put() stores to IndexedDB and, with
 *   ?cacheExport=1, hands the blob to window.siSaveCache(key, base64) (exposed by tools/cache export).
 * Keys = kind + algorithm version + params + 64-bit hash of the input arrays, so stale data is
 *   impossible: changed meshes or a bumped version give a new key. ?nocache=1 bypasses everything.
 * Blob format: u32 headerBytes | header JSON (utf8, padded to 4) | typed arrays back to back.
 *   header = { meta: <json fields>, arrays: [{ name, type: 'f32'|'u32', length }] }.
 */

export type CacheArrays = Record<string, Float32Array | Uint32Array>;
export interface CacheEntry { meta: Record<string, unknown>; arrays: CacheArrays }

const Q = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
const OFF = Q.get('nocache') === '1';
const EXPORT = Q.get('cacheExport') === '1';

/** 64-bit (two 32-bit lanes) hash over the raw bytes of the given arrays. ~50 ms per 20 MB. */
export function hashArrays(...arrs: Array<Float32Array | Uint32Array | Uint8Array>): string {
  let h1 = 0x811c9dc5 | 0, h2 = 0x9e3779b9 | 0;
  for (const a of arrs) {
    const n4 = a.byteLength >>> 2;
    const u = new Uint32Array(a.buffer, a.byteOffset, n4);
    for (let i = 0; i < n4; i++) {
      const v = u[i]!;
      h1 = Math.imul(h1 ^ v, 0x01000193);
      h2 = Math.imul(h2 ^ (v >>> 7 | v << 25), 0x85ebca6b) + i | 0;
    }
    const tail = new Uint8Array(a.buffer, a.byteOffset + n4 * 4, a.byteLength - n4 * 4);
    for (const b of tail) { h1 = Math.imul(h1 ^ b, 0x01000193); h2 = Math.imul(h2 ^ b, 0x85ebca6b); }
    h1 = Math.imul(h1 ^ a.byteLength, 0x01000193); h2 = Math.imul(h2 ^ a.byteLength, 0xc2b2ae35);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function encodeEntry(e: CacheEntry): Uint8Array {
  const names = Object.keys(e.arrays);
  const header = { meta: e.meta, arrays: names.map((n) => ({ name: n, type: e.arrays[n] instanceof Float32Array ? 'f32' : 'u32', length: e.arrays[n]!.length })) };
  const hb = new TextEncoder().encode(JSON.stringify(header));
  const hpad = (hb.length + 3) & ~3;
  let total = 4 + hpad; for (const n of names) total += e.arrays[n]!.byteLength;
  const out = new Uint8Array(total);
  new DataView(out.buffer).setUint32(0, hpad, true);
  out.set(hb, 4); out.fill(0x20, 4 + hb.length, 4 + hpad); // pad with spaces (valid JSON whitespace)
  let o = 4 + hpad;
  for (const n of names) { const a = e.arrays[n]!; out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), o); o += a.byteLength; }
  return out;
}

export function decodeEntry(buf: ArrayBuffer): CacheEntry {
  const hpad = new DataView(buf).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hpad))) as
    { meta: Record<string, unknown>; arrays: Array<{ name: string; type: 'f32' | 'u32'; length: number }> };
  const arrays: CacheArrays = {}; let o = 4 + hpad;
  for (const a of header.arrays) {
    const bytes = buf.slice(o, o + a.length * 4); // copy -> 4-byte aligned, owns its buffer
    arrays[a.name] = a.type === 'f32' ? new Float32Array(bytes) : new Uint32Array(bytes);
    o += a.length * 4;
  }
  return { meta: header.meta, arrays };
}

let dbP: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  if (dbP) return dbP;
  dbP = new Promise((res) => {
    try {
      const r = indexedDB.open('si-build-cache', 1);
      r.onupgradeneeded = (): void => { r.result.createObjectStore('b'); };
      r.onsuccess = (): void => res(r.result);
      r.onerror = (): void => res(null);
    } catch { res(null); }
  });
  return dbP;
}

/** Look a key up: static file first, then IndexedDB. null = miss (or ?nocache=1). */
export async function cacheGet(key: string): Promise<CacheEntry | null> {
  if (OFF) return null;
  try {
    const r = await fetch(`sicache/${key}.bin`);
    if (r.ok && (r.headers.get('content-type') ?? '').indexOf('text/html') < 0) {
      const e = decodeEntry(await r.arrayBuffer());
      console.error('[CACHE] file hit', key);
      return e;
    }
  } catch { /* no static cache */ }
  try {
    const d = await db();
    if (d) {
      const v = await new Promise<ArrayBuffer | undefined>((res) => {
        const q = d.transaction('b', 'readonly').objectStore('b').get(key);
        q.onsuccess = (): void => res(q.result as ArrayBuffer | undefined); q.onerror = (): void => res(undefined);
      });
      if (v) { console.error('[CACHE] idb hit', key); return decodeEntry(v); }
    }
  } catch { /* idb unavailable */ }
  console.error('[CACHE] miss', key);
  return null;
}

/** Store a freshly built entry (IndexedDB + optional export to the bench tool). Never throws. */
export async function cachePut(key: string, e: CacheEntry): Promise<void> {
  if (OFF) return;
  const blob = encodeEntry(e);
  try {
    const d = await db();
    if (d) await new Promise<void>((res) => {
      const t = d.transaction('b', 'readwrite'); t.objectStore('b').put(blob.buffer, key);
      t.oncomplete = (): void => res(); t.onerror = (): void => res(); t.onabort = (): void => res();
    });
  } catch { /* idb unavailable */ }
  const save = (globalThis as unknown as { siSaveCache?: (k: string, b64: string, part: number, parts: number) => Promise<void> }).siSaveCache;
  if (EXPORT && save) {
    // base64 in 8 MB chunks (CDP message size), reassembled by the exporter.
    const CH = 6 * 1024 * 1024, parts = Math.ceil(blob.length / CH);
    for (let p = 0; p < parts; p++) {
      const sub = blob.subarray(p * CH, Math.min(blob.length, (p + 1) * CH));
      let s = ''; for (let i = 0; i < sub.length; i += 0x8000) s += String.fromCharCode(...sub.subarray(i, i + 0x8000));
      await save(key, btoa(s), p, parts);
    }
    console.error('[CACHE] exported', key, blob.length);
  }
}
