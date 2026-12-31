/* gridRing.ts - walk the square grid nearest-ring-first.
 *
 * Purpose: the ONE ring walk the streaming caches share (scatter cells in
 * render/scatter/cellPlanner.ts, grass patches in render/grass/grassPatchCache.ts).
 * A ring is the perimeter of the box of half-size `ring` around (cx0, cz0); the
 * walk visits near cells before far ones, which is what lets a budgeted stream
 * finish the near field first and report a meaningful stop ring.
 * Inputs: ring index, centre cell, a `visit` callback; false from `visit` stops
 * the walk immediately (budget spent, buffer full).
 * Outputs: true = the whole ring was visited.
 * Invariants: visit ORDER is part of the contract - the scatter stream generates
 *   cells in exactly this order, and the worker request list follows it; the
 *   corner order (bottom/top rows first, then sides) must not change.
 * How to change safely: any order change alters which cells a budgeted frame
 *   generates first - re-run the settle tests (StreamStats.nearDone) after. */

/** Visit the perimeter of the box of half-size `ring` around (cx0, cz0),
 * nearest ring first; stop when `visit` returns false. */
export function walkRing(
  ring: number,
  cx0: number,
  cz0: number,
  visit: (ix: number, iz: number) => boolean
): boolean {
  if (ring === 0) return visit(cx0, cz0);
  for (let i = -ring; i <= ring; i++) {
    if (!visit(cx0 + i, cz0 - ring) || !visit(cx0 + i, cz0 + ring)) return false;
  }
  for (let j = -ring + 1; j <= ring - 1; j++) {
    if (!visit(cx0 - ring, cz0 + j) || !visit(cx0 + ring, cz0 + j)) return false;
  }
  return true;
}
