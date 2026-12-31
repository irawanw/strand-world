/**
 * cwbvh.ts - BVH2 -> CWBVH (compressed 8-wide BVH) encoder.
 *
 * Port of tinybvh (MIT, J. Bikker) BVH8_CWBVH::ConvertFrom + SlotPermutation + CWBVHQuantExp,
 * the node format of Ylitie, Karras, Laine 2017 "Efficient Incoherent Ray Traversal on GPUs
 * Through Compressed Wide BVHs". Collapse BVH2 -> BVH8 is the greedy largest-surface-area
 * expansion (tinybvh's earlier MBVH::ConvertFrom), not its newer cost-optimal DP.
 *
 * Input: a BVH2 in buildBvhSah layout (8 floats/node: bmin xyz, a, bmax xyz, b; leaf a =
 * first|0x80000000 and b = count <= 3; interior a/b = child node indices).
 * Output (per tree):
 *   nodes  Float32Array, 20 floats (5 vec4) per node, tinybvh layout:
 *          n0 = lo.xyz, bytes(ex+127, ey+127, ez+127, imask)
 *          n1 = childBaseIndex (u32, node units), primBaseIndex (u32, caller units), meta[8]
 *          n2..n4 = qlo.x[8] qlo.y[8] qlo.z[8] qhi.x[8] qhi.y[8] qhi.z[8] (bytes)
 *   prims  leaf primitives in output order, as BVH2 leaf slots (first + j)
 * childBaseIndex is relative to node 0 of this tree; primBaseIndex counts prims * primStride.
 */

const quantExp = (extent: number): number => {
  if (!(extent > 0)) return -126;
  const f = new Float32Array([extent * (1 / 255)]);
  const b = new Uint32Array(f.buffer)[0]!;
  const e = ((b >>> 23) & 255) - 127;
  if (e < -126) return -126;
  if (e > 125) return 126;
  return (b & 0x7fffff) ? e + 1 : e;
};

export interface Cwbvh { nodes: Float32Array; prims: Uint32Array; nodeCount: number }

export function encodeCwbvh(bvh: Float32Array, root: number, primStride: number): Cwbvh {
  const nu = new Uint32Array(bvh.buffer, bvh.byteOffset, bvh.length);
  const isLeaf = (n: number): boolean => (nu[n * 8 + 3]! & 0x80000000) !== 0;
  const area = (n: number): number => {
    const o = n * 8, dx = bvh[o + 4]! - bvh[o]!, dy = bvh[o + 5]! - bvh[o + 1]!, dz = bvh[o + 6]! - bvh[o + 2]!;
    return dx * dy + dy * dz + dz * dx;
  };
  const words: number[] = []; // u32 words, 20 per node
  const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
  const fbits = (x: number): number => { f32[0] = x; return u32[0]!; };
  const prims: number[] = [];
  // queue of (bvh2 node, output address); the root may itself be a leaf (wrapped).
  const queue: Array<[number, number]> = [[root, 0]];
  let nextAddr = 1;
  for (let k = 0; k < 20; k++) words.push(0);
  for (let qi = 0; qi < queue.length; qi++) {
    const [n, addr] = queue[qi]!;
    let kids = isLeaf(n) ? [n] : [nu[n * 8 + 3]!, nu[n * 8 + 7]!];
    while (kids.length < 8) {
      let best = -1, bestA = -1;
      for (let i = 0; i < kids.length; i++) {
        const c = kids[i]!;
        if (isLeaf(c)) continue;
        const a = area(c);
        if (a > bestA) { bestA = a; best = i; }
      }
      if (best < 0) break;
      const c = kids[best]!;
      kids.splice(best, 1, nu[c * 8 + 3]!, nu[c * 8 + 7]!);
    }
    const o = n * 8;
    const lo = [bvh[o]!, bvh[o + 1]!, bvh[o + 2]!], hi = [bvh[o + 4]!, bvh[o + 5]!, bvh[o + 6]!];
    const e = [0, 1, 2].map((k) => quantExp(hi[k]! - lo[k]!));
    const rs = e.map((x) => { u32[0] = ((127 - x) << 23) >>> 0; return f32[0]!; }); // 2^-e exact
    // SlotPermutation (greedy octant ordering)
    const nc = [(lo[0]! + hi[0]!) * 0.5, (lo[1]! + hi[1]!) * 0.5, (lo[2]! + hi[2]!) * 0.5];
    const cost: number[][] = [];
    for (let s = 0; s < 8; s++) {
      cost.push([]);
      for (let i = 0; i < 8; i++) {
        if (i >= kids.length) { cost[s]!.push(Infinity); continue; }
        const c = kids[i]! * 8;
        const d = [0, 1, 2].map((k) => (bvh[c + k]! + bvh[c + 4 + k]!) * 0.5 - nc[k]!);
        cost[s]!.push(((s & 4) ? -d[0]! : d[0]!) + ((s & 2) ? -d[1]! : d[1]!) + ((s & 1) ? -d[2]! : d[2]!));
      }
    }
    const assign = [-1, -1, -1, -1, -1, -1, -1, -1], slotEmpty = [true, true, true, true, true, true, true, true];
    for (;;) {
      let mc = Infinity, ms = -1, mi = -1;
      for (let s = 0; s < 8; s++) if (slotEmpty[s]) for (let i = 0; i < 8; i++) {
        if (assign[i] === -1 && cost[s]![i]! < mc) { mc = cost[s]![i]!; ms = s; mi = i; }
      }
      if (ms === -1) break;
      slotEmpty[ms] = false; assign[mi] = ms;
    }
    const slotKid = [-1, -1, -1, -1, -1, -1, -1, -1];
    for (let i = 0; i < kids.length; i++) if (assign[i]! >= 0) slotKid[assign[i]!] = kids[i]!;
    const q = new Uint8Array(48), meta = new Uint8Array(8);
    let imask = 0, innerCount = 0, childBase = 0, leafTris = 0, primBase = 0;
    for (let i = 0; i < 8; i++) {
      const c = slotKid[i]!;
      if (c < 0) { q[i] = q[i + 8] = q[i + 16] = 255; q[i + 24] = q[i + 32] = q[i + 40] = 0; continue; }
      const co = c * 8;
      for (let k = 0; k < 3; k++) {
        q[i + 8 * k] = Math.max(0, Math.min(255, Math.floor((bvh[co + k]! - lo[k]!) * rs[k]!)));
        q[i + 24 + 8 * k] = Math.max(0, Math.min(255, Math.ceil((bvh[co + 4 + k]! - lo[k]!) * rs[k]!)));
      }
      if (!isLeaf(c)) {
        const a = nextAddr++;
        if (innerCount++ === 0) childBase = a;
        imask |= 1 << i;
        meta[i] = (1 << 5) | (24 + i);
        queue.push([c, a]);
        for (let k = 0; k < 20; k++) words.push(0);
        continue;
      }
      const cnt = nu[co + 7]!, first = nu[co + 3]! & 0x7fffffff;
      if (cnt === 0 || cnt > 3) throw new Error(`cwbvh: leaf with ${cnt} prims (need 1..3)`);
      if (leafTris === 0) primBase = prims.length * primStride;
      const unary = cnt === 1 ? 1 : cnt === 2 ? 3 : 7;
      meta[i] = (unary << 5) | leafTris;
      leafTris += cnt;
      for (let j = 0; j < cnt; j++) prims.push(first + j);
    }
    if (leafTris > 24) throw new Error('cwbvh: > 24 leaf prims in one node');
    const w = addr * 20;
    words[w] = fbits(lo[0]!); words[w + 1] = fbits(lo[1]!); words[w + 2] = fbits(lo[2]!);
    words[w + 3] = ((e[0]! + 127) | ((e[1]! + 127) << 8) | ((e[2]! + 127) << 16) | (imask << 24)) >>> 0;
    words[w + 4] = childBase; words[w + 5] = primBase;
    words[w + 6] = (meta[0]! | (meta[1]! << 8) | (meta[2]! << 16) | (meta[3]! << 24)) >>> 0;
    words[w + 7] = (meta[4]! | (meta[5]! << 8) | (meta[6]! << 16) | (meta[7]! << 24)) >>> 0;
    for (let k = 0; k < 12; k++) words[w + 8 + k] = (q[k * 4]! | (q[k * 4 + 1]! << 8) | (q[k * 4 + 2]! << 16) | (q[k * 4 + 3]! << 24)) >>> 0;
  }
  const out = new Uint32Array(words);
  return { nodes: new Float32Array(out.buffer), prims: new Uint32Array(prims), nodeCount: nextAddr };
}
