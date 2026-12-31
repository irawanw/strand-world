/** trailBBoxCache.ts - the path's bounding box, computed once per shape, not per point.
 * Purpose: every CPU reader of the worn path (`habitatSplatConfigAt` per splat texel,
 * `habitatTrailGrassMul` per grass tile, `habitatTrailForbMul` per seed head) answers with
 * `trailInfluence`, which walks EVERY segment of the polyline - so arming a path made the
 * whole world pay an 18-segment scan at every point, and no shader kill could take it back
 * (planner 02:35: trail +2.5 ms with `tk=TRAIL` and `gk=TRAIL` both on). `trailBBox` and
 * `bboxHit` in trail.ts were written for exactly this and nothing called them; this file
 * caches the box on the shape's identity so the bake asks once per bake, not once per point.
 * Inputs: the active TrailShape and a ground point, metres.
 * Outputs: true when the point is inside the box, i.e. worth measuring against the path.
 * Invariants: the box is `trailReachM` plus the wobble amplitude, so it is WIDER than any
 * reader's real influence - a miss is always a no-op (the caller's own identity: 1, or
 * `SPLAT_V1`), never a lost strip. It never caches across shapes: a new composition or seed
 * rebuilds the shape object, and identity is the key.
 * How to change safely: widen, never narrow, the reach - a tight box erases the strip the
 * same way a tight GPU box did (P3f: strip check 0.973 against a floor of 0.755). */
import { bboxHit, trailBBox, trailReachM, type TrailShape } from './trail';

/** The widest distance any reader can still notice the path, from shape fields alone:
 * half width + wobble + edge (`trailReachM`) plus the wobble amplitude again, which the
 * bay and the per-capsule half can add on top of it. */
function trailBoxReachM(s: TrailShape): number {
  return trailReachM(s) + Math.abs(s.wobbleM) + (s.bay?.bayM ?? 0) + (s.bay?.ampScaleM ?? 0);
}

let cachedShape: TrailShape | null = null;
let cachedBox: readonly [number, number, number, number] | null = null;

/** Does this ground point lie where the path can still change an answer? */
export function trailBBoxHit(s: TrailShape, x: number, z: number): boolean {
  if (s !== cachedShape || cachedBox === null) {
    cachedShape = s;
    cachedBox = trailBBox(s, trailBoxReachM(s));
  }
  return bboxHit(cachedBox, x, z);
}
