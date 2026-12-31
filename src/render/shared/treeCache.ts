/* treeCache.ts - OAK4 Step B3: IndexedDB-backed cache for the pure data stage + a worker pool
 * wrapper. A rebuild is deterministic per key, so storing the typed arrays once makes the next
 * page load near-instant. QuotaExceededError (or any IDB failure) degrades to a plain rebuild —
 * caching is an optimisation, never a correctness dependency.
 * Inputs: a TreeProfile + seed. Outputs: TreeData. Invariants: stale BUILD_VERSION keys are
 * rejected; at most one in-flight worker; every request resolves exactly once.
 * How to change safely: the DB name/store/key format are the contract with buildData.TreeData;
 * bump BUILD_VERSION to invalidate all old entries at once. */
import type { TreeProfile } from '../../config/trees/profile';
import { profileHash } from '../../config/trees/profile';
import { BUILD_VERSION } from './buildData';
import type { TreeData } from './buildData';
import type { BuildRequest, BuildResponse } from './buildWorker';
import { decodeTreeData, treeFileName } from './treeBin';

const DB_NAME = 'strand-trees';
const STORE = 'trees';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Read a cached build. Resolves null on a miss, a version mismatch, or any IDB failure. */
async function getCached(key: string): Promise<TreeData | null> {
  try {
    const db = await openDb();
    return await new Promise<TreeData | null>((resolve) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => {
        const v = req.result as TreeData | undefined;
        resolve(v && v.v === BUILD_VERSION ? v : null);
      };
      req.onerror = () => resolve(null);
    });
  } catch { return null; }
}

/** Write a build. A full/quota-rejected IDB never propagates — the caller already has the data. */
async function putCached(key: string, data: TreeData): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(data, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve(); // QuotaExceededError -> degrade silently
    });
  } catch { /* no IDB (private mode / worker): ignore */ }
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (d: TreeData) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./buildWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<BuildResponse>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if ('error' in e.data) p.reject(new Error(e.data.error));
    else p.resolve(e.data.out);
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'tree build worker failed'));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

/** Ask the worker for a build (no cache). Resolves with the transferred TreeData. */
export function buildInWorker(profile: TreeProfile, seed: number, years?: number): Promise<TreeData> {
  const id = nextId++;
  return new Promise<TreeData>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    const req: BuildRequest = years === undefined ? { id, profile, seed } : { id, profile, seed, years };
    getWorker().postMessage(req);
  });
}

/** FW3: the static tier between IDB and the worker. A cold profile has no IDB
 *  entry; fetching the pre-baked TreeData is < 1 s instead of a ~6 s rebuild. */
async function getStatic(profile: TreeProfile, seed: number): Promise<TreeData | null> {
  try {
    const url = `${import.meta.env.BASE_URL}trees/${treeFileName(profileHash(profile), seed)}`;
    const resp = await fetch(url, { cache: 'force-cache' });
    if (!resp.ok) return null;
    const buf = await resp.arrayBuffer();
    const tDecode = performance.now();
    const data = decodeTreeData(buf);
    console.info(`[FW3] static decode ${(performance.now() - tDecode).toFixed(0)}ms key ${data?.key ?? 'null'}`);
    return data;
  } catch { return null; }
}

/** The one entry point: IDB -> static file -> worker build. `source` tells the
 *  harness which tier answered; `cached` stays true only for an IDB hit. */
export async function loadTreeData(profile: TreeProfile, seed: number, years?: number): Promise<{
  data: TreeData; cached: boolean; ms: number; source: 'idb' | 'static' | 'worker';
}> {
  const key = `${profileHash(profile)}|${seed}|${BUILD_VERSION}`;
  const t0 = performance.now();
  // A cold IndexedDB OPEN alone costs ~1.6 s here, so the two fast tiers race:
  // on a warm profile IDB wins, on a cold one the static file wins. Both run in
  // parallel; whichever has data first is returned and the other is discarded.
  const idbP = getCached(key).then((d) => ({ d, source: 'idb' as const }));
  const fileP = (years === undefined ? getStatic(profile, seed) : Promise.resolve(null))
    .then((d) => ({ d, source: 'static' as const }));
  const first = await Promise.race([idbP, fileP]);
  if (first.d) {
    if (first.source === 'static' && first.d.key !== key) {
      const idb = await idbP;
      if (idb.d) return { data: idb.d, cached: true, ms: performance.now() - t0, source: 'idb' };
    } else {
      if (first.source === 'static') void putCached(key, first.d);
      return { data: first.d, cached: first.source === 'idb', ms: performance.now() - t0, source: first.source };
    }
  }
  // The first settlement may be a MISS (a cold IDB miss can beat the download).
  // Wait for the other tier before paying for a rebuild.
  const [idb, file] = await Promise.all([idbP, fileP]);
  if (idb.d) return { data: idb.d, cached: true, ms: performance.now() - t0, source: 'idb' };
  if (file.d && file.d.key === key) {
    void putCached(key, file.d);
    return { data: file.d, cached: false, ms: performance.now() - t0, source: 'static' };
  }
  const data = await buildInWorker(profile, seed, years);
  void putCached(key, data); // fire-and-forget: a quota error must not block the first frame
  return { data, cached: false, ms: performance.now() - t0, source: 'worker' };
}
