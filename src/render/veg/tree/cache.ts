/* cache.ts - the grown tree as BYTES (OAK3 step 2e, TREE_ARCH §6): a 40-year row builds in
 * seconds, and the build is DETERMINISTIC per (row, seed, years) - so the game generates each
 * kind ONCE (worker) and reloads a compact skeleton from cache (IndexedDB now, or a baked
 * asset file) instead of re-growing on every load. The load budget is <= 50 ms; encode/decode
 * are pure array copies, so the budget is the memcpy plus a dir recompute.
 *
 * Layout (one ArrayBuffer, little-endian, all views 4-byte aligned):
 *   u32 magic 'TSKL'(0x54534B4C) | u32 version(1) | u32 n
 *   Int32 x 4n: per metamer parent, main, lat, packed = order | year << 8 | flags << 16
 *               (flags bit0 apicalAlive, bit1 latAlive)
 *   Float32 x 6n: per metamer p0.xyz, p1.xyz (world metres)
 * dir is NOT stored: extend guarantees dir === normalize(p1 - p0), so decode recomputes it
 * exactly (and checkSkeleton's "dir along p0->p1" holds to the bit). q/v are per-year data
 * (types.ts rule) and are not cached: 0 after decode, allocate rewrites them the next year.
 * p0/p1 quantise to f32 (~0.1 mm at tree scale): attachment survives because a child's p0 and
 * its host's p1 were the SAME number when encoded, so they quantise to the same f32.
 *
 * How to change safely: bump version on any layout change (decode rejects mismatches); never
 * add per-year fields to the byte layout - cache files must survive a re-tune of light. */
import type { Skeleton } from './types';

const MAGIC = 0x5453_4b4c;
const VERSION = 1;

/** Skeleton -> compact ArrayBuffer (see layout header). */
export function encodeSkeleton(sk: Skeleton): ArrayBuffer {
  const n = sk.m.length;
  const buf = new ArrayBuffer(12 + 16 * n + 24 * n);
  const u32 = new Uint32Array(buf, 0, 3);
  u32[0] = MAGIC;
  u32[1] = VERSION;
  u32[2] = n;
  const links = new Int32Array(buf, 12, 4 * n);
  const pos = new Float32Array(buf, 12 + 16 * n, 6 * n);
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    links[i * 4] = mm.parent;
    links[i * 4 + 1] = mm.main;
    links[i * 4 + 2] = mm.lat;
    links[i * 4 + 3] = mm.order | (mm.year << 8) | ((mm.apicalAlive ? 1 : 0) | (mm.latAlive ? 2 : 0)) << 16;
    pos[i * 6] = mm.p0[0];
    pos[i * 6 + 1] = mm.p0[1];
    pos[i * 6 + 2] = mm.p0[2];
    pos[i * 6 + 3] = mm.p1[0];
    pos[i * 6 + 4] = mm.p1[1];
    pos[i * 6 + 5] = mm.p1[2];
  }
  return buf;
}

/** ArrayBuffer -> Skeleton. Throws on a wrong magic/version (a stale cache file must fail
 * loudly, not grow a corrupt tree). */
export function decodeSkeleton(buf: ArrayBuffer): Skeleton {
  const head = new Uint32Array(buf, 0, 3);
  if (head[0] !== MAGIC || head[1] !== VERSION) throw new Error(`skeleton cache: bad magic/version ${head[0]}/${head[1]}`);
  const n = head[2]!;
  const links = new Int32Array(buf, 12, 4 * n);
  const pos = new Float32Array(buf, 12 + 16 * n, 6 * n);
  const m: Skeleton['m'] = new Array(n);
  for (let i = 0; i < n; i++) {
    const packed = links[i * 4 + 3]!;
    const p0: [number, number, number] = [pos[i * 6]!, pos[i * 6 + 1]!, pos[i * 6 + 2]!];
    const p1: [number, number, number] = [pos[i * 6 + 3]!, pos[i * 6 + 4]!, pos[i * 6 + 5]!];
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const dz = p1[2] - p0[2];
    const l = Math.hypot(dx, dy, dz) || 1;
    m[i] = {
      parent: links[i * 4]!, main: links[i * 4 + 1]!, lat: links[i * 4 + 2]!,
      p0, p1, dir: [dx / l, dy / l, dz / l],
      order: packed & 0xff, year: (packed >>> 8) & 0xff,
      q: 0, v: 0,
      apicalAlive: (packed >>> 16 & 1) === 1, latAlive: (packed >>> 17 & 1) === 1,
    };
  }
  return { m };
}

/** Per-row memo: the same (row object, seed, years) grows ONCE per session. The row object
 * is the identity (rows are module constants); the returned GrowResult is SHARED - callers
 * must treat the skeleton as read-only (the lab only reads). The game layer wraps the same
 * contract around IndexedDB: cache.ts owns the bytes, the caller owns the storage. */
const memo = new WeakMap<object, Map<string, unknown>>();

export function growCached<R>(row: object, key: string, build: () => R): R {
  let byKey = memo.get(row);
  if (!byKey) {
    byKey = new Map();
    memo.set(row, byKey);
  }
  const hit = byKey.get(key);
  if (hit !== undefined) return hit as R;
  const made = build();
  byKey.set(key, made);
  return made;
}
