/* cleanUrl.ts - put the address the player TYPED back in the address bar after boot.
 * Purpose: the demo builds write their defaults (real, gpu, lab, oak, field, pose) into
 *   the URL before the bundle runs, so every module that reads the query sees one mode.
 *   The player never needs those (user 12-28: "no redirect to those many param url except
 *   we debug"), so once every system is ready the typed address is restored.
 * Inputs: window.__STRAND_TYPED_SEARCH, stashed by index.html's first inline script
 *   BEFORE any default is written. Outputs: one history.replaceState, no navigation.
 * Invariants: `?debug=...` typed by the user keeps the full list (debugging wants it);
 *   nothing reloads; a module that reads the query after this sees only typed keys, so
 *   call it only after bootReady() (every system built and ready).
 * How to change safely: keep the stash in index.html the very first script. */
declare global {
  interface Window { __STRAND_TYPED_SEARCH?: string }
}

export function restoreTypedUrl(): void {
  if (typeof window === 'undefined') return;
  const typed = window.__STRAND_TYPED_SEARCH;
  if (typed === undefined || typed === location.search) return;
  if (new URLSearchParams(typed).has('debug')) return;
  history.replaceState(history.state, '', location.pathname + typed + location.hash);
}
