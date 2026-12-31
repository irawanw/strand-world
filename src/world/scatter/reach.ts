/* reach.ts - how much of a packed instance buffer a cheap pass may draw (PF1b).
 * Purpose: the two offscreen sea passes re-render the frustum at 0.35 of the canvas and
 * are GEOMETRY-bound, not pixel-bound (measured on the 3060, 1080p high, 11-01: the
 * reflection pass at `sea_shore` costs 12.0 ms with the scatter in it and 1.9 ms without,
 * while the pixels it writes are 8 % of the frame). The scatter streams pack EVERY
 * instance inside their draw ring - rocks and trees out to 400 m - and one instanced draw
 * per (variant, LOD) means three.js cannot cull the instances a second camera does not
 * see; the whole ring is re-vertex-shaded. Cutting the draw to the instances near the
 * shore keeps what the mirror can actually resolve: at 0.35 of 1920x1080 a 6 m palm is
 * ~2 texels wide by ~120 m, so instances beyond the reach contribute nothing but cost.
 *
 * Inputs: the per-instance squared distances a stream wrote this frame, in PACK ORDER,
 * plus a squared radius. Outputs: the prefix length to draw.
 * Invariants: pure, allocation-free, and the answer is CONSERVATIVE the safe way - it
 * never drops an in-reach instance. Pack order is nearest-ring-first (`cellStream`), so
 * the distances are almost sorted; the prefix ends at the LAST in-reach record, which can
 * include a few out-of-reach ones that sit in the same ring band. Keeping a handful of
 * extra instances is cheap; losing a palm that was in reach is a visible hole in the
 * mirror, and one the shot harness cannot see at 0.35 resolution.
 * How to change safely: if the pack order ever stops being nearest-first, this stays
 * correct (it scans everything) but the prefix degenerates to `n`, i.e. no cut - so the
 * cost claim, not the image, is what breaks. Pinned by reach.test.ts. */

/** One past the last record of `dist[0..n]` inside `rSq`; `n` if all of them are. */
export function reachPrefix(dist: Float32Array, n: number, rSq: number): number {
  let k = 0;
  for (let i = 0; i < n; i++) if (dist[i]! <= rSq) k = i + 1;
  return k;
}
