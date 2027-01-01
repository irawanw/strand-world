/* cleanUrl.ts - ends the start: from here on the address the player typed is all there is to read.
 * Purpose: a build's defaults never stand in the address bar (core/pageSearch.ts holds them while the world is built).
 * Inputs: window.__STRAND_QUERY. Outputs: none.
 * Invariants: call it only after every system is built and ready; `?debug=...` keeps the full list, in the address too.
 * How to change safely: the last inline script of index.html sets what this drops. */
import '../core/pageSearch';

export function dropStartQuery(): void {
  if (typeof window !== 'undefined') delete window.__STRAND_QUERY;
}
