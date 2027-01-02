/* ptGrowCache.ts - the browser cache of PT worker grow replies (user 12-29: "make many variant but
 * of course load time still cheap use cache or something").
 * Purpose: a tree variant grown once is read back from IndexedDB on later visits instead of
 *   regrown (each oak grow is ~2-4 s of worker CPU at boot, 8 of them contend with the site,
 *   seat and ground-plant workers).
 * Inputs: a key (ptBuild: the worker bundle's hashed URL + the recipe JSON) and the reply object
 *   (typed arrays, structured-cloned by IndexedDB).
 * Outputs: cachedGrow(key) -> the stored reply or null; storeGrow(key, reply) fire-and-forget.
 * Invariants: never throws and never blocks the boot on a failure (no IndexedDB, private mode,
 *   quota, version change: it is a miss); keys carry the worker bundle hash, so any worker or
 *   TreeGen change is a new key; old keys are dropped when the bundle hash changes
 *   (pruneOtherBundles) so the store holds one build's trees.
 * How to change safely: the stored value is the worker's wire reply exactly; a wire change in
 *   pt.worker.ts changes the bundle hash, so no version field is needed. */
const DB = 'strand-pt-grow';
const STORE = 'grow';

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}

let dbP: Promise<IDBDatabase | null> | null = null;
const db = (): Promise<IDBDatabase | null> => (dbP ??= open());

export async function cachedGrow<T>(key: string): Promise<T | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((resolve) => {
    try {
      const req = d.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

/** Drop every entry whose bundle prefix (the part before the first '|') is not this one, once per
 *  page: a key-only cursor (a value cursor loaded every stored ~50 MB tree and starved the writes). */
let pruned = false;
function pruneOtherBundles(d: IDBDatabase, key: string): void {
  if (pruned) return;
  pruned = true;
  const bundle = key.slice(0, key.indexOf('|') + 1);
  try {
    const store = d.transaction(STORE, 'readwrite').objectStore(STORE);
    const req = store.openKeyCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return;
      if (!String(c.key).startsWith(bundle)) store.delete(c.key);
      c.continue();
    };
  } catch { /* a miss next time */ }
}

/** Resolves once the loading screen is gone (at once where there is none). */
function loaderGone(): Promise<void> {
  return new Promise((resolve) => {
    const look = (): void => {
      if (typeof document === 'undefined' || !document.getElementById('loader')) resolve(); else setTimeout(look, 1000);
    };
    look();
  });
}
/** Writes run one per STORE_GAP_MS after the load: ~10-50 MB each, they slowed a first visit's boot. */
const STORE_GAP_MS = 1500;
let writes: Promise<unknown> = Promise.resolve();

export function storeGrow(key: string, reply: unknown): void {
  writes = writes.then(loaderGone).then(() => new Promise((r) => setTimeout(r, STORE_GAP_MS))).then(db).then((d) => {
    if (!d) return;
    try {
      pruneOtherBundles(d, key);
      const tx = d.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(reply, key);
      tx.onerror = tx.onabort = () => console.warn(`[pt] grow cache store failed: ${String(tx.error)}`);
    } catch (e) { console.warn(`[pt] grow cache store failed: ${String(e)}`); }
  });
}
