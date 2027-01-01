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

/** One more pt worker (veg/pt/forestStream.ts). */
export const spawnPtWorker = (): Worker => new Worker(PT_WORKER_URL, { type: 'module' });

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
 *  the browser (ptGrowCache, keyed by the recipe, the worker bundle's hashed URL and a number to raise when stored
 *  replies must not be used again). The reply is stored later, so nobody may write into its maps. `mapsFrom`:
 *  a noMaps recipe takes that build's maps. `first`: ahead of the plants that wait in the grow
 *  queue (the forest: the site, seat and bake jobs all wait for it). */
export async function buildPtAssets(recipe: PtRecipe,
  o: { cache?: boolean; first?: boolean; mapsFrom?: Promise<PtBuildResult> } = {}): Promise<PtBuildResult> {
  const { cachedGrow, storeGrow } = await import('./ptGrowCache');
  const key = o.cache ? `${PT_WORKER_URL}#2|${JSON.stringify(recipe)}` : null;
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
