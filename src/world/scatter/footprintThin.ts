/* footprintThin.ts (KINDS_AT_SCALE K3) - a wider crown claims its footprint.
 *
 * Purpose: the tree site grid (rtlab/scene policyTrees) is spaced for ONE crown - the ecotope's
 *   primary tree. When a site draws a wider variant (big, veryBig), its crown would sink into the
 *   neighbours planted for the narrower one. This drops the neighbours that crown covers.
 * Inputs: site records (x at +0, z at +2, `stride` floats per site), the variant layer of each
 *   site, the world crown radius of each layer, the grid's design radius `rGrid` (the primary's
 *   crown) and the grid step, and a 0..1 priority per site (its variant hash).
 * Rule: a pair (i, j) with max(r_i, r_j) > rGrid must stand at least
 *   step * (r_i + r_j) / (2 * rGrid) apart - the same RELATIVE crown overlap the primary canopy
 *   has on its own grid. Pairs no wider than the primary keep the grid's own density untouched.
 * Order: wider crowns first, then lower priority value: a site's fate depends only on the sites
 *   within the widest spacing of it, so adding a row elsewhere never reshuffles the world.
 * Outputs: Uint8Array keep (1 = planted), same order as the records.
 * Invariants: no numbers of its own (radii, step and rGrid are the caller's data); deterministic.
 * How to change safely: a different overlap per ecotope = scale `step` at the call site. */

export interface FootprintInput {
  records: Float32Array;
  stride: number;
  layer: Uint8Array;
  crownR: readonly number[];
  rGrid: number;
  step: number;
  priority: (i: number) => number;
}

export function footprintKeep(o: FootprintInput): Uint8Array {
  const n = o.records.length / o.stride, keep = new Uint8Array(n).fill(1);
  const k = o.step / (2 * o.rGrid), rMax = Math.max(...o.crownR);
  if (!(rMax > o.rGrid)) return keep;
  const cell = 2 * rMax * k; // the widest spacing any pair can need
  const wide: number[] = [];
  for (let i = 0; i < n; i++) if (o.crownR[o.layer[i]!]! > o.rGrid) wide.push(i);
  const pri = new Float64Array(n);
  for (const i of wide) pri[i] = o.priority(i);
  wide.sort((a, b) => (o.crownR[o.layer[b]!]! - o.crownR[o.layer[a]!]!) || (pri[a]! - pri[b]!));

  // Accepted wide crowns in a hash grid; every narrower site only has to test against them.
  const grid = new Map<number, number[]>();
  const key = (ix: number, iz: number): number => (ix + 32768) * 65536 + (iz + 32768);
  const x = (i: number): number => o.records[i * o.stride]!, z = (i: number): number => o.records[i * o.stride + 2]!;
  const blocked = (i: number): boolean => {
    const xi = x(i), zi = z(i), ri = o.crownR[o.layer[i]!]!;
    const cx = Math.floor(xi / cell), cz = Math.floor(zi / cell);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      for (const j of grid.get(key(cx + dx, cz + dz)) ?? []) {
        const need = k * (ri + o.crownR[o.layer[j]!]!);
        if ((x(j) - xi) ** 2 + (z(j) - zi) ** 2 < need * need) return true;
      }
    }
    return false;
  };
  for (const i of wide) {
    if (blocked(i)) { keep[i] = 0; continue; }
    const kk = key(Math.floor(x(i) / cell), Math.floor(z(i) / cell));
    const list = grid.get(kk);
    if (list) list.push(i); else grid.set(kk, [i]);
  }
  for (let i = 0; i < n; i++) if (o.crownR[o.layer[i]!]! <= o.rGrid && blocked(i)) keep[i] = 0;
  return keep;
}
