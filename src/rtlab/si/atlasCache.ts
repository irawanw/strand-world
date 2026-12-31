/* atlasCache.ts - X8 step 2: IndexedDB cache for the packed rgba8 atlas layers. The SI bake
 * is an offline-quality ray trace (127 s on the 3060 for our 25 m oak), so a cold boot writes
 * one 115 MB layer set once and every later boot reads it back. Inputs: three Uint8Array layers
 * (one baked frame grid). Outputs: the same bytes on a cache hit. Invariants: keyed by a content
 * version - bump it when the bake or the tree changes, never reuse a stale atlas. The old 204 MB
 * PNG set is never fetched. How to change safely: change ATLAS_CACHE_KEY with the bake. */
import { ATLAS_PX } from './atlas';

const DB = 'strand-si-atlas', STORE = 'layers';
/** X10 R6b: NEW key for the 12 m oak's atlas - the 25 m v9 cache holds the wrong tree.
 *  Bump again with every rebake; a stale hit makes the impostor show the wrong silhouette. */
export const ATLAS_CACHE_KEY = 'forest_oak_x10_12m_v1';

interface Cached { key: string; albedo: ArrayBuffer; nd: ArrayBuffer; vis: ArrayBuffer; ms: number }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function readCachedAtlas(): Promise<Cached | null> {
  try {
    const db = await open();
    const value = await new Promise<Cached | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(ATLAS_CACHE_KEY);
      req.onsuccess = () => resolve(req.result as Cached | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!value || value.albedo.byteLength !== ATLAS_PX * ATLAS_PX * 4) return null;
    return value;
  } catch { return null; } // private mode / quota / no IDB: just bake again
}

export async function writeCachedAtlas(layers: { albedo: ArrayBuffer; nd: ArrayBuffer; vis: ArrayBuffer }, ms: number): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ key: ATLAS_CACHE_KEY, ...layers, ms } satisfies Cached, ATLAS_CACHE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) { console.log('[SI] atlas cache write skipped', String(e)); }
}
