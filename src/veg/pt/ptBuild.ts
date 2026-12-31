/* ptBuild.ts - build a ProcThreeTree asset OFF the main thread (main-thread client).
 * Purpose: spawn src/workers/pt.worker.ts, hand it a PtRecipe + LOD grid factors, and
 * rebuild real THREE.BufferGeometries from the transferred typed arrays it replies
 * with (wood + foliage per LOD level, every attribute copied generically so wind /
 * joint attributes ride along untouched).
 * Inputs: PtRecipe (ptRecipe.ts). LOD grid factors come from TreeGen's own
 * planTreeLODs 'full' profile (worker-side), so they track the editor's numbers.
 * Outputs: { lods: [{ wood, leaf, woodTris, leafTris }], maps, ms } - geometries ready
 * for the pt materials, maps as raw texel blocks for DataTexture wrapping.
 * Invariants: one worker per build, terminated on reply/error (no pool yet - PT.3's
 * stand integration decides reuse); all geometry bytes are transferred, never copied
 * after the worker slices its own. Failure rejects; the caller decides the fallback.
 * How to change safely: keep the wire types (PtWire*) in sync with pt.worker.ts. */
import * as THREE from 'three';
import type { PtRecipe } from './ptRecipe';
// The pt worker bundle's own (content-hashed) URL: every pt worker spawns from it, and the grow
// cache keys on it, so any worker or TreeGen change misses the cache (user 12-29 tree variants).
import PT_WORKER_URL from '../../workers/pt.worker.ts?worker&url';

export interface PtWireAttr {
  data: Float32Array | Uint16Array | Uint32Array;
  itemSize: number;
  /** Uint8/Uint16 attributes TreeGen marks normalized (wind, color) must stay so. */
  normalized?: boolean;
}
export interface PtWireGeo {
  attrs: Record<string, PtWireAttr>;
  index: Uint16Array | Uint32Array | null;
}
export interface PtWireMap {
  data: Uint8Array;
  w: number;
  h: number;
}
export interface PtWireMaps {
  bark: { albedo: PtWireMap; normal: PtWireMap; orm: PtWireMap };
  leaf: { albedo: PtWireMap; normal: PtWireMap; orm: PtWireMap };
}
export interface PtLod {
  wood: THREE.BufferGeometry;
  leaf: THREE.BufferGeometry;
  woodTris: number;
  leafTris: number;
}
export interface PtBuildResult {
  lods: PtLod[];
  maps: PtWireMaps;
  /** planTreeLODs 'full' grid factors for L1/L2 (L0 is factor-free full detail). */
  factors: number[];
  /** worker-side stage times (ms): grow, all LOD decimations, both map sets,
   *  and the TreeGen stem count of the L0 grow (per-head tris = L0/stems). */
  ms: { grow: number; lods: number; maps: number; stems?: number };
}

const trisOf = (g: THREE.BufferGeometry): number =>
  (g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3;

function toGeometry(w: PtWireGeo): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(w.attrs)) {
    const attr = new THREE.BufferAttribute(a.data, a.itemSize);
    if (a.normalized) attr.normalized = true;
    g.setAttribute(name, attr);
  }
  if (w.index) g.setIndex(new THREE.BufferAttribute(w.index, 1));
  return g;
}

export interface OakSitesInput {
  seed: number;
  /** raw DEM bytes (DemSource.bytes), cloned by postMessage - null = procedural-only height */
  demBytes: ArrayBuffer | null;
  /** the window's wood map (assets/wood, tools/bake_wood_map.mjs); null = the height rule */
  woodBytes?: ArrayBuffer | null;
  /** plain TrailShape object (structured-cloneable) or null */
  trailShape: unknown;
  /** candidate extent [minX, minZ, maxX, maxZ] (PT.8c2: the DEM window) */
  extent: readonly [number, number, number, number];
}

export interface OakSitesResult {
  records: Float32Array;
  count: number;
  ms: number;
  /** CP7 B2: 1024^2 RGBA8 world-space terrain normal field (same extent as sites). */
  normals: Uint8Array | null;
  slopeN: number;
  slopeMs: number;
}

/** PT.8a: habitat oak sites (src/world/scatter/oakSites.ts) computed in the pt
 * worker - the fieldRecordAt pass over ~930k candidates stays off the boot path. */
export function buildOakSites(input: OakSitesInput): Promise<OakSitesResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(PT_WORKER_URL, { type: 'module' });
    worker.onmessage = (e: MessageEvent) => {
      worker.terminate();
      const m = e.data as { error?: string; records?: ArrayBuffer; count?: number; ms?: number;
        normals?: ArrayBuffer; slopeMs?: number; slopeN?: number };
      if (m.error || !m.records || !m.count) { reject(new Error(`oakSites failed: ${m.error ?? 'bad reply'}`)); return; }
      resolve({ records: new Float32Array(m.records), count: m.count, ms: m.ms ?? 0,
        normals: m.normals ? new Uint8Array(m.normals) : null, slopeN: m.slopeN ?? 1024, slopeMs: m.slopeMs ?? 0 });
    };
    worker.onerror = (ev) => { worker.terminate(); reject(new Error(`oakSites worker error: ${ev.message}`)); };
    worker.postMessage({ kind: 'oakSites', ...input });
  });
}

/** Boot split of buildOakSites: n workers each take a contiguous band of candidate
 * rows (same global grid, so the row-order concat is byte-identical to one pass;
 * band 0 also bakes the slope normals). `seat(r)` then runs the K4 slope seat in the
 * same workers on their own band (r = wood base radius x treeScale) and writes the
 * seated y into `records` IN PLACE; `close()` drops the workers without seating. */
export interface OakSitesPar extends OakSitesResult {
  seat(r: number): Promise<number>;
  close(): void;
}

export async function buildOakSitesPar(input: OakSitesInput, n: number): Promise<OakSitesPar> {
  const t0 = performance.now();
  const workers = Array.from({ length: n }, () =>
    new Worker(PT_WORKER_URL, { type: 'module' }));
  const close = (): void => { for (const w of workers) w.terminate(); };
  const ask = <T>(w: Worker, msg: object, take: (m: Record<string, unknown>) => T): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      w.onmessage = (e: MessageEvent) => {
        const m = e.data as Record<string, unknown>;
        if (m.error) reject(new Error(`oakSites band failed: ${String(m.error)}`)); else resolve(take(m));
      };
      w.onerror = (ev) => reject(new Error(`oakSites band worker error: ${ev.message}`));
      w.postMessage(msg);
    });
  let bands: { records: Float32Array; normals: Uint8Array | null; slopeN: number; slopeMs: number }[];
  try {
    bands = await Promise.all(workers.map((w, b) => ask(w, { kind: 'oakSites', ...input, band: [b, n], slope: b === 0 },
      (m) => ({ records: new Float32Array(m.records as ArrayBuffer),
        normals: m.normals ? new Uint8Array(m.normals as ArrayBuffer) : null,
        slopeN: (m.slopeN as number | undefined) ?? 1024, slopeMs: (m.slopeMs as number | undefined) ?? 0 }))));
  } catch (err) { close(); throw err; }
  const records = new Float32Array(bands.reduce((a, b) => a + b.records.length, 0));
  const offs: number[] = [];
  for (let b = 0, o = 0; b < n; o += bands[b]!.records.length, b++) { offs.push(o); records.set(bands[b]!.records, o); }
  if (records.length === 0) { close(); throw new Error('oakSites failed: no sites'); }
  const seat = async (r: number): Promise<number> => {
    const s0 = performance.now();
    try {
      await Promise.all(workers.map((w, b) => ask(w, { kind: 'oakSeat', r }, (m) => {
        // only y (the seat's output): the caller may have rescaled records[i*6+4] meanwhile
        // (tree variant sizes), and the worker copy still holds the grid scale
        const src = new Float32Array(m.records as ArrayBuffer), o = offs[b]!;
        for (let i = 1; i < src.length; i += 6) records[o + i] = src[i]!;
      })));
    } finally { close(); }
    return performance.now() - s0;
  };
  return { records, count: records.length / 6, ms: performance.now() - t0, normals: bands[0]!.normals,
    slopeN: bands[0]!.slopeN, slopeMs: bands[0]!.slopeMs, seat, close };
}

/** Build the full-plan L0/L1/L2 LODs + bark/leaf maps for one recipe in a worker. */
type PtReply = { error?: string; lods?: { wood: PtWireGeo; leaf: PtWireGeo }[]; maps?: PtWireMaps | null;
  factors?: number[]; ms?: PtBuildResult['ms'] };

/** Grow workers stay up between recipes: a fresh one parses and warms TreeGen again, and one per
 *  plant (35 at boot) starved the site workers. Half the machine's threads, dropped when idle. */
const GROW_WORKERS = Math.min(8, Math.max(2, Math.floor(((typeof navigator === 'undefined' ? 0 : navigator.hardwareConcurrency) || 8) / 2)));
const growQueue: { recipe: PtRecipe; first: boolean; resolve: (r: PtReply) => void; reject: (e: Error) => void }[] = [];
let growing = 0;

/** Work through the queue on one worker; a crashed worker fails its recipe and is replaced. */
function runGrowWorker(): void {
  growing++;
  const worker = new Worker(PT_WORKER_URL, { type: 'module' });
  const next = (): void => {
    const job = growQueue.shift();
    if (!job) { worker.terminate(); growing--; return; }
    worker.onmessage = (e: MessageEvent) => { job.resolve(e.data as PtReply); next(); };
    worker.onerror = (e) => {
      worker.terminate(); growing--;
      job.reject(new Error(`pt worker error: ${e.message}`));
      if (growQueue.length > 0) runGrowWorker();
    };
    worker.postMessage({ recipe: job.recipe });
  };
  next();
}

/** One worker grow (reply as sent: typed arrays, structured-cloneable for the cache). */
function growInWorker(recipe: PtRecipe, first: boolean): Promise<PtReply> {
  return new Promise((resolve, reject) => {
    const at = first ? growQueue.findIndex((q) => !q.first) : -1;
    growQueue.splice(at < 0 ? growQueue.length : at, 0, { recipe, first, resolve, reject });
    if (growing < GROW_WORKERS) runGrowWorker();
  });
}

/** Grow a PT asset in the worker. `cache` (user 12-29 tree variants): reuse the reply stored in
 *  the browser (ptGrowCache, keyed by the recipe and the worker bundle's hashed URL). `mapsFrom`:
 *  a noMaps recipe takes that build's maps. `first`: ahead of the plants that wait in the grow
 *  queue (the forest: the site, seat and bake jobs all wait for it). */
export async function buildPtAssets(recipe: PtRecipe,
  o: { cache?: boolean; first?: boolean; mapsFrom?: Promise<PtBuildResult> } = {}): Promise<PtBuildResult> {
  const { cachedGrow, storeGrow } = await import('./ptGrowCache');
  const key = o.cache ? `${PT_WORKER_URL}|${JSON.stringify(recipe)}` : null;
  const hit = key ? await cachedGrow<PtReply>(key) : null;
  const m = hit ?? await growInWorker(recipe, o.first === true);
  const maps = m.maps ?? (o.mapsFrom ? (await o.mapsFrom).maps : null);
  if (m.error || !m.lods || !maps || !m.factors || !m.ms) throw new Error(`pt build failed: ${m.error ?? 'bad reply'}`);
  if (key && !hit) storeGrow(key, m); // fire-and-forget; a full or blocked store just misses next time
  const lods = m.lods.map((l) => {
    const wood = toGeometry(l.wood), leaf = toGeometry(l.leaf);
    return { wood, leaf, woodTris: trisOf(wood), leafTris: trisOf(leaf) };
  });
  // PT.10d: a lowest-LOD-only build replies with one level; the impostor
  // bake indexes three slots (0 = source, 2 = aux), so repeat that level.
  return { lods: lods.length === 1 ? [lods[0]!, lods[0]!, lods[0]!] : lods, maps, factors: m.factors,
    ms: hit ? { ...m.ms, grow: 0, lods: 0, maps: 0 } : m.ms };
}
