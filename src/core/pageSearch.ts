/* pageSearch.ts - the page's settings as a query string, without showing them in the address bar.
 * Purpose: a build's own defaults (real, gpu, lab, pose, ...) are for the modules to read, not for the player to see.
 * Inputs: window.__STRAND_QUERY, set by the last inline script of index.html, which also puts the typed address back
 *   before the bundle runs; else the address. Outputs: pageSearch().
 * Invariants: '' where there is no page (Node, workers). Once the world is ready app/cleanUrl.ts drops the stash, and
 *   the address alone counts.
 * How to change safely: read settings through this or core/urlQuery.ts, never from `location`. */
declare global {
  interface Window { __STRAND_QUERY?: string }
}

export function pageSearch(): string {
  const w = typeof window === 'undefined' ? undefined : window;
  return w?.__STRAND_QUERY ?? w?.location?.search ?? (typeof location === 'undefined' ? '' : location.search);
}
