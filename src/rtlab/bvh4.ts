/* bvh4.ts - collapse a BVH2 (from buildBvh) into 4-wide nodes (R1 REDO f.2).
 * Each node holds 4 child AABBs; a child is a leaf (mn.w bit31 set, low bits = first plant,
 * mx.w = count) or an internal Node4 index. Layout = 2 x array<vec4f,4> = 128 B.
 * Input: Bvh (nodes count*8, boxes sorted). Output: nodes4 (count4*32) + the SAME boxes.
 * Invariants: every plant in exactly one leaf; depth <= 15 (32-entry stack, 4 children/test).
 * How to change safely: the Node4 layout must match trace4.wgsl.
 */
import type { Bvh } from './bvh';

const LEAF = 0x80000000;

export interface Bvh4 { nodes: Float32Array; boxes: Float32Array; nodeCount: number; maxDepth: number }

export function buildBvh4(bvh: Bvh): Bvh4 {
  const nu = new Uint32Array(bvh.nodes.buffer);
  const nodes = new Float32Array((bvh.nodeCount + 1) * 32);
  const nu4 = new Uint32Array(nodes.buffer);
  let count = 0, maxDepth = 0;
  const isLeaf = (i: number): boolean => (nu[i * 8 + 3]! & LEAF) !== 0;

  /** Fill child slot c of node `base` from BVH2 node `ni` (leaf or internal). */
  const put = (base: number, c: number, ni: number, depth: number): void => {
    const s = base + c * 4, e = base + 16 + c * 4;
    for (let k = 0; k < 3; k++) { nodes[s + k] = bvh.nodes[ni * 8 + k]!; nodes[e + k] = bvh.nodes[ni * 8 + 4 + k]!; }
    if (isLeaf(ni)) {
      nu4[s + 3] = (nu[ni * 8 + 3]! & 0x7fffffff) | LEAF;
      nodes[e + 3] = nu[ni * 8 + 7]!;
    } else {
      nu4[s + 3] = build(ni, depth + 1);
      nodes[e + 3] = 0;
    }
  };

  /** Build a Node4 from BVH2 node `ni`: its two children's children become the 4 slots;
   *  a child that is itself a leaf is promoted into one slot. */
  const build = (ni: number, depth: number): number => {
    const base = count++ * 32;
    maxDepth = Math.max(maxDepth, depth);
    for (let c = 0; c < 4; c++) {
      const s = base + c * 4, e = base + 16 + c * 4;
      nodes[s] = nodes[s + 1] = nodes[s + 2] = 1e30; nu4[s + 3] = 0;
      nodes[e] = nodes[e + 1] = nodes[e + 2] = -1e30; nodes[e + 3] = 0;
    }
    const l = nu[ni * 8 + 3]!, r = nu[ni * 8 + 7]!;
    if (isLeaf(l)) put(base, 0, l, depth);
    else { put(base, 0, nu[l * 8 + 3]!, depth); put(base, 1, nu[l * 8 + 7]!, depth); }
    if (isLeaf(r)) put(base, 2, r, depth);
    else { put(base, 2, nu[r * 8 + 3]!, depth); put(base, 3, nu[r * 8 + 7]!, depth); }
    return base / 32;
  };

  const root = build(0, 0);
  if (root !== 0) throw new Error('BVH4 root must be node 0');
  if (maxDepth > 15) throw new Error(`BVH4 depth ${maxDepth} > 15`);
  return { nodes: nodes.subarray(0, count * 32), boxes: bvh.boxes, nodeCount: count, maxDepth };
}
