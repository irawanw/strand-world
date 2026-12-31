/* scCaps.ts - OAK3-5a: the rings the children do NOT close get a cap (user 17:00 "there is hole
 * in main body", planner 17:13 "keep the caps - no open loop anywhere").
 *
 * Purpose: two helpers for render/veg/scTubes.ts - decide which rings stay open after the skin
 * (planCaps) and emit each cap as a flat bark fan from the ring rim to its own axis vertex
 * (emitCaps). They live apart from the builder because the builder is at its line budget and the
 * cap policy is its own decision: SC2's skin makes the tubes, this decides where the tube system
 * ENDS.
 *
 * A ring is closed by ANY child skinned to it: the two-pointer band uses every rim arc of its
 * parent ring, so one non-steep child with a ring covers the whole circle. Two things leave a
 * ring open, both measured on the 40-year oak with tools/oak_mesh_holes.mjs (count-1 edges = the
 * open loops):
 *  a) no child with a ring: a chain end, a cut stub, or a dome whose last ring fell under the
 *     builder's tip skip - the cylinder simply stops and you see its pale inside;
 *  b) ONLY steep children: each join is a cone from this ring's AXIS vertex, so nothing attaches
 *     to the ring's circle and the annulus between the circle and those cones is open (rule A.1,
 *     tree/chains.ts `carry`, demoted the one that mattered - a thick successor at 95 deg - from
 *     cone to skinned band, so the trunk ends in wood, not a lid).
 * Node 0's ring is the trunk's bottom circle: an open loop seen from below, so it gets a cap too.
 *
 * Invariants: the cap is bark, not a new material - the fan re-uses the ring's own rim uv and the
 * axis vertex's centre uv, so it samples the same bark tile the ring around it does. The gate is
 * chains.test.ts: the emitted surface has ZERO count-1 edges.
 * How to change safely: keep the winding rule in emitCaps; rerun tools/oak_mesh_holes.mjs
 * (OPEN count-1 edges must stay 0). */
import type { Ring } from './scRing';

/** Which rings the children leave open, so they need a cap. `steepAt(i)` must agree with the
 * skin's join rule (same `carry` guard) or a capped ring gets double-covered or a hole. */
export function planCaps(rings: (Ring | undefined)[], parent: Int32Array, steepAt: (i: number) => boolean, n: number): { cap: Uint8Array; caps: number } {
  const cap = new Uint8Array(n);
  const covered = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    const p = parent[i]!;
    if (p < 0 || !rings[i] || !rings[p]) continue;
    if (!steepAt(i)) covered[p] = 1; // the band from this child uses every arc of p's circle
  }
  cap[0] = rings[0] ? 1 : 0;
  for (let p = 1; p < n; p++) if (rings[p] && !covered[p]) cap[p] = 1;
  let caps = 0;
  for (let p = 0; p < n; p++) if (cap[p]) caps++;
  return { cap, caps };
}

/** One flat fan per open ring: rim verts exactly on the ring (so no hairline gap is traded for
 * the hole) and the ring's own axis vertex as the centre. Winding (v_k, v_k+1, axis) faces
 * +tangent: the ring is walked with increasing angle in the right-handed frame (t, n, b), so
 * (v_k+1 - v_k) x (axis - v_k) = r^2 da (b x n) ... = +t, i.e. up the tube, away from the wood.
 * Node 0's cap is the trunk bottom: the wood is UP from it, so that fan is wound the other way.
 * Returns the new write cursor into `idx`, which must have seg triangles of room per capped ring. */
export function emitCaps(idx: Uint32Array, w: number, rings: (Ring | undefined)[], cap: Uint8Array, n: number): number {
  for (let p = 0; p < n; p++) {
    const pr = cap[p] ? rings[p] : undefined;
    if (!pr) continue;
    const ax = pr.base + pr.seg + 1;
    for (let k = 0; k < pr.seg; k++) {
      const v0 = pr.base + k,
        v1 = pr.base + k + 1;
      if (p === 0) {
        idx[w++] = v0;
        idx[w++] = ax;
        idx[w++] = v1;
      } else {
        idx[w++] = v0;
        idx[w++] = v1;
        idx[w++] = ax;
      }
    }
  }
  return w;
}
