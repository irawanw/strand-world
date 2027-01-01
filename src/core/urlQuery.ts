/* urlQuery.ts - the ONE cached reader of the page's query string (GC3/GC3b).
 * Purpose: per-frame/per-instance gates used to call `new URLSearchParams` (and then
 * `location.search`) on every invocation. GC3 removed the parse; GC3b removes the
 * native getter from the hot path too: in the page the live URL is read ONCE PER FRAME
 * by a rAF tick (plus popstate/hashchange), and `urlParam()` only reads a cached string.
 * Inputs: `location.search` (window-first, so stubs still work).
 * Outputs: `urlParams()` -> shared URLSearchParams, `urlParam(name)` -> string|null,
 * `refreshUrlQuery()` -> force a re-read (the rAF tick and tests use it).
 * Invariants: Node has no page/rAF at module load - then every call reads live, so the
 * existing URL-stub tests keep working; a changed search is seen on the NEXT FRAME in
 * the page (immediately via refreshUrlQuery), never stale across a real navigation.
 * Do not mutate the returned params. How to change safely: keep the native read in
 * readSearch() only; never put a `location.*` access inside urlParam()/urlParams(). */
const EMPTY = new URLSearchParams();
const HAS_PAGE = typeof window !== 'undefined' || typeof location !== 'undefined';
let cachedFrom: string | null | undefined;
let cached: URLSearchParams = EMPTY;

/** The only native URL read in this module. */
function readSearch(): string | null {
  const w = typeof window === 'undefined' ? undefined : window;
  const l = typeof location === 'undefined' ? undefined : location;
  const s = w?.__STRAND_QUERY ?? w?.location?.search ?? l?.search;
  return s === undefined ? null : s;
}

/** Re-read the live URL now (one native read). Also exported for tests. */
export function refreshUrlQuery(): void {
  const s = readSearch();
  if (s !== cachedFrom) {
    cachedFrom = s;
    cached = s === null ? EMPTY : new URLSearchParams(s);
  }
}

if (HAS_PAGE) {
  refreshUrlQuery(); // boot value, before the first frame
  if (typeof requestAnimationFrame === 'function') {
    const tick = (): void => { refreshUrlQuery(); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  if (typeof addEventListener === 'function') {
    addEventListener('popstate', refreshUrlQuery);
    addEventListener('hashchange', refreshUrlQuery);
  }
}

/** Shared params for the current frame. No native read in the page. */
export function urlParams(): URLSearchParams {
  if (!HAS_PAGE) refreshUrlQuery(); // Node/tests: no rAF tick, read live each call
  return cached;
}

/** One parameter of the current URL, or null (also in Node). */
export function urlParam(name: string): string | null {
  return urlParams().get(name);
}

/** FW1: the SI forest overlay is OFF in the mesh-only walk lab whatever the URL.
 * One reader for the three boot sites (system list, terrain node graph, device
 * limits), so `?lab=fw&forest=1` cannot half-arm the overlay. */
export function forestOverlayOn(): boolean {
  return urlParam('forest') === '1' && urlParam('lab') !== 'fw';
}
