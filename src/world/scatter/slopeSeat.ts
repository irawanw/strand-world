/* slopeSeat.ts (KINDS_AT_SCALE K4) - seat a tree's base on the LOWEST ground under its trunk.
 *
 * Purpose: a site record stores the ground height at the trunk CENTRE. On a slope the downhill
 *   side of the trunk then floats by slope x base radius - invisible on a thin trunk, a visible
 *   gap under a big oak's 1-2 m flared base. Seating at the lowest ground around the base ring
 *   buries the uphill side instead (roots run into the hill), which reads as planted.
 * Inputs: the model's wood positions (its own metres, base at y = min), site records
 *   (x +0, y +1, z +2, `stride` floats), each site's world base radius, heightAt.
 * Outputs: woodBaseRadius = the widest horizontal reach of the lowest band of wood (the root
 *   flare at the ground line); seatOnSlope lowers record y in place (never raises it).
 * Invariants: the radius is read from the model, never typed; the impostor and the mesh read
 *   the SAME record y, so the hand-off between them cannot jump.
 * How to change safely: more ring samples = finer on rough ground; keep y <= the centre height. */

/** Fraction of the wood's height that counts as "at the ground" (the flare's lowest band). */
const BASE_BAND = 0.02;
/** Points on the base ring (plus the centre already in the record). */
const RING = 8;

export function woodBaseRadius(pos: ArrayLike<number>): number {
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < pos.length; i += 3) { const y = pos[i]!; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const top = minY + (maxY - minY) * BASE_BAND;
  let r2 = 0;
  for (let i = 0; i < pos.length; i += 3) {
    if (pos[i + 1]! > top) continue;
    const d = pos[i]! * pos[i]! + pos[i + 2]! * pos[i + 2]!;
    if (d > r2) r2 = d;
  }
  return Math.sqrt(r2);
}

export function seatOnSlope(records: Float32Array, stride: number, radiusOf: (i: number) => number,
  heightAt: (x: number, z: number) => number): void {
  const n = records.length / stride;
  for (let i = 0; i < n; i++) {
    const o = i * stride, x = records[o]!, z = records[o + 2]!, r = radiusOf(i);
    let y = records[o + 1]!;
    for (let k = 0; k < RING; k++) {
      const a = (k / RING) * Math.PI * 2;
      y = Math.min(y, heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r));
    }
    records[o + 1] = y;
  }
}
