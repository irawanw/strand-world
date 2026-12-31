/* bvh.ts - CPU Morton LBVH builder (playbook §4.2, copied as written).
 * Input: Box Float32Array(n*8) from scene.ts. Output: nodes Float32Array(count*8) with
 * the sorted boxes (leaf ranges contiguous). Node 0 is the root.
 *   Internal: a = left index, b = right index. Leaf: a = first|0x80000000, b = count.
 * Invariants: every plant in exactly one leaf; internal bounds contain children; depth <= 30
 * (T36 - the WGSL traversal stack is 32). The key packing m*2^22+i is exact in float64
 * while n < 4 194 304; larger scenes must be split into cells first.
 * How to change safely: the node byte layout must stay in sync with common.wgsl Node. */
function expand10(v: number): number {
  v &= 1023;
  v = (v | (v << 16)) & 0x030000FF;
  v = (v | (v << 8)) & 0x0300F00F;
  v = (v | (v << 4)) & 0x030C30C3;
  v = (v | (v << 2)) & 0x09249249;
  return v >>> 0;
}

export interface Bvh {
  nodes: Float32Array;
  boxes: Float32Array;
  nodeCount: number;
  maxDepth: number;
}

export function buildBvh(box: Float32Array, leafSize = 4): Bvh {
  const n = box.length / 8;
  if (n === 0) throw new Error('buildBvh: empty scene');
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < n; i++) {
    const o = i * 8;
    const cx = (box[o]! + box[o + 4]!) / 2, cy = (box[o + 1]! + box[o + 5]!) / 2, cz = (box[o + 2]! + box[o + 6]!) / 2;
    mnx = Math.min(mnx, cx); mny = Math.min(mny, cy); mnz = Math.min(mnz, cz);
    mxx = Math.max(mxx, cx); mxy = Math.max(mxy, cy); mxz = Math.max(mxz, cz);
  }
  if (n >= 4194304) throw new Error('n too large for key packing; split into cells');
  const keys = new Float64Array(n);
  const q = (v: number, a: number, b: number): number =>
    Math.min(1023, Math.max(0, Math.floor(((v - a) / Math.max(b - a, 1e-6)) * 1024)));
  for (let i = 0; i < n; i++) {
    const o = i * 8;
    const m = (expand10(q((box[o]! + box[o + 4]!) / 2, mnx, mxx)) << 2 |
               expand10(q((box[o + 1]! + box[o + 5]!) / 2, mny, mxy)) << 1 |
               expand10(q((box[o + 2]! + box[o + 6]!) / 2, mnz, mxz))) >>> 0;
    keys[i] = m * 4194304 + i;
  }
  keys.sort();
  const order = new Uint32Array(n), codes = new Uint32Array(n);
  for (let i = 0; i < n; i++) { order[i] = keys[i]! % 4194304; codes[i] = Math.floor(keys[i]! / 4194304); }
  const sorted = new Float32Array(n * 8);
  for (let i = 0; i < n; i++) sorted.set(box.subarray(order[i]! * 8, order[i]! * 8 + 8), i * 8);

  // Safe bound: a binary tree with at most n leaves has at most 2n-1 nodes. The
  // playbook's 2*ceil(n/leafSize)+1 is too small when splits make sub-leafSize leaves.
  const maxNodes = 2 * n + 1;
  const nodes = new Float32Array(maxNodes * 8);
  const nu = new Uint32Array(nodes.buffer);
  let count = 0, maxDepth = 0;
  const build = (lo: number, hi: number, depth: number): number => {
    const id = count++;
    maxDepth = Math.max(maxDepth, depth);
    if (hi - lo <= leafSize) {
      const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
      for (let i = lo; i < hi; i++) for (let k = 0; k < 3; k++) {
        a[k] = Math.min(a[k]!, sorted[i * 8 + k]!);
        b[k] = Math.max(b[k]!, sorted[i * 8 + 4 + k]!);
      }
      nodes.set(a, id * 8);
      nu[id * 8 + 3] = (lo | 0x80000000) >>> 0;
      nodes.set(b, id * 8 + 4);
      nu[id * 8 + 7] = hi - lo;
      return id;
    }
    let mid = (lo + hi) >> 1;
    const c0 = codes[lo]!, c1 = codes[hi - 1]!;
    if (c0 !== c1) {
      const bit = 31 - Math.clz32(c0 ^ c1), mask = 1 << bit;
      let a = lo, b = hi - 1;
      while (a < b) { const m = (a + b) >> 1; if (codes[m]! & mask) b = m; else a = m + 1; }
      mid = a;
      if (mid <= lo || mid >= hi) mid = (lo + hi) >> 1;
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
  if (maxDepth > 30) throw new Error(`BVH depth ${maxDepth} > 30: traversal stack would overflow (T36)`);
  return { nodes: nodes.subarray(0, count * 8), boxes: sorted, nodeCount: count, maxDepth };
}
