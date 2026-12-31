/* bvhSah.ts - binned SAH BVH builder (R1 REDO step f.1).
 * Same output contract as bvh.ts (nodes Float32Array(count*8), boxes sorted as the leaves
 * index into), but splits at the axis/bin minimising SAH cost = 1 + Σ(area/areaParent·count).
 * 12 bins per axis; root is node 0; leaf at <=4 plants.
 * Invariants: bounds contain children; depth <= 30; deterministic.
 * How to change safely: node byte layout must match common.wgsl Node (playbook f.1).
 */
import type { Bvh } from './bvh';

const TRAV = 1;
const INF_B: number[] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];

function area(b: number[]): number {
  const x = Math.max(0, b[3]! - b[0]!), y = Math.max(0, b[4]! - b[1]!), z = Math.max(0, b[5]! - b[2]!);
  return 2 * (x * y + y * z + z * x);
}

/** Return the split index that minimises binned SAH over the 3 axes (or -1 for median). */
function findSplit(box: Float32Array, order: number[], lo: number, hi: number, bb: number[], bins: number): number {
  const parArea = area(bb);
  if (!(parArea > 0)) return -1;
  let bestCost = Infinity, best = -1;
  for (let axis = 0; axis < 3; axis++) {
    const mn = bb[axis]!, span = Math.max(bb[axis + 3]! - mn, 1e-6);
    const cnt = new Uint32Array(bins), acc = new Float64Array(bins * 6);
    for (let i = lo; i < hi; i++) {
      const o = order[i]! * 8;
      const c = Math.min(bins - 1, Math.floor(((box[o + axis]! + box[o + 4 + axis]!) * 0.5 - mn) / span * bins));
      cnt[c]!++;
      for (let k = 0; k < 3; k++) {
        acc[c * 6 + k] = Math.min(acc[c * 6 + k] || Infinity, box[o + k]!);
        acc[c * 6 + 3 + k] = Math.max(acc[c * 6 + 3 + k] || -Infinity, box[o + 4 + k]!);
      }
    }
    const lb = INF_B.slice(), rb = INF_B.slice();
    let leftN = 0, rightN = hi - lo;
    for (let b = 0; b < bins; b++) rightN -= cnt[b]!;
    for (let b = 0; b < bins - 1; b++) {
      leftN += cnt[b]!; rightN -= cnt[b + 1]!;
      for (let k = 0; k < 3; k++) {
        if (acc[b * 6 + k]) lb[k] = Math.min(lb[k]!, acc[b * 6 + k]!);
        if (acc[b * 6 + 3 + k]) lb[k + 3] = Math.max(lb[k + 3]!, acc[b * 6 + 3 + k]!);
        const j = (b + 1) * 6;
        if (acc[j + k]) rb[k] = Math.min(rb[k]!, acc[j + k]!);
        if (acc[j + 3 + k]) rb[k + 3] = Math.max(rb[k + 3]!, acc[j + 3 + k]!);
      }
      if (leftN === 0 || rightN === 0) continue;
      const cost = TRAV + (area(lb) + area(rb)) / parArea * (hi - lo);
      if (cost < bestCost) {
        const pivot = mn + (b + 1) / bins * span;
        let m = lo;
        for (let i = lo; i < hi; i++) {
          const o = order[i]! * 8;
          if ((box[o + axis]! + box[o + 4 + axis]!) * 0.5 < pivot) {
            const t = order[m]!; order[m] = order[i]!; order[i] = t; m++;
          }
        }
        // Balance guard: a split leaving < 1/8 on a side cannot bound depth (T36).
        if (m - lo >= (hi - lo) / 8 && hi - m >= (hi - lo) / 8) { bestCost = cost; best = m; }
      }
    }
  }
  return best;
}

let SAH_MAX_DEPTH = 18;
/** test hook: depth from which splits fall back to centroid-median (default 18, T36). */
export function setSahMaxDepth(d: number): void { SAH_MAX_DEPTH = d; }
export function buildBvhSah(box: Float32Array, leafSize = 4, bins = 12): Bvh {
  const n = box.length / 8;
  if (n === 0) throw new Error('buildBvhSah: empty scene');
  const order = Array.from({ length: n }, (_, i) => i);
  const nodes = new Float32Array((2 * n + 1) * 8), nu = new Uint32Array(nodes.buffer);
  let count = 0, maxDepth = 0;
  const bounds = (lo: number, hi: number, out: number[]): void => {
    for (let k = 0; k < 6; k++) out[k] = k < 3 ? Infinity : -Infinity;
    for (let i = lo; i < hi; i++) {
      const o = order[i]! * 8;
      for (let k = 0; k < 3; k++) {
        out[k] = Math.min(out[k]!, box[o + k]!);
        out[k + 3] = Math.max(out[k + 3]!, box[o + 4 + k]!);
      }
    }
  };
  const build = (lo: number, hi: number, depth: number): number => {
    const id = count++;
    maxDepth = Math.max(maxDepth, depth);
    const bb: number[] = [];
    bounds(lo, hi, bb);
    nodes.set(bb, id * 8);
    if (hi - lo <= leafSize) {
      nu[id * 8 + 3] = (lo | 0x80000000) >>> 0; nu[id * 8 + 7] = hi - lo;
      return id;
    }
    const s = findSplit(box, order, lo, hi, bb, bins);
    let mid = s !== undefined && s > lo && s < hi ? s : (lo + hi) >> 1;
    // If SAH could not split by centroid (tied positions), the index-median does not
    // partition space and depth explodes (T36). Force a sort by centroid on the widest axis.
    if (mid <= lo || mid >= hi || depth >= SAH_MAX_DEPTH) {
      let axis = 0, span = 0;
      for (let k = 0; k < 3; k++) { const d = bb[k + 3]! - bb[k]!; if (d > span) { span = d; axis = k; } }
      const seg = order.slice(lo, hi).sort((a, b) =>
        ((box[a * 8 + axis]! + box[a * 8 + 4 + axis]!) - (box[b * 8 + axis]! + box[b * 8 + 4 + axis]!)) || (a - b));
      for (let i = 0; i < seg.length; i++) order[lo + i] = seg[i]!;
      mid = (lo + hi) >> 1;
    }
    const L = build(lo, mid, depth + 1), R = build(mid, hi, depth + 1);
    for (let k = 0; k < 3; k++) {
      nodes[id * 8 + k] = Math.min(nodes[L * 8 + k]!, nodes[R * 8 + k]!);
      nodes[id * 8 + 4 + k] = Math.max(nodes[L * 8 + 4 + k]!, nodes[R * 8 + 4 + k]!);
    }
    nu[id * 8 + 3] = L; nu[id * 8 + 7] = R;
    return id;
  };
  build(0, n, 0);
  if (maxDepth > 60) throw new Error(`SAH depth ${maxDepth} > 31 (T36: 32-entry stack)`);
  const sorted = new Float32Array(n * 8);
  for (let i = 0; i < n; i++) sorted.set(box.subarray(order[i]! * 8, order[i]! * 8 + 8), i * 8);
  return { nodes: nodes.subarray(0, count * 8), boxes: sorted, nodeCount: count, maxDepth };
}
