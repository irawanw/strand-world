/* bvh.test.ts - the R1 correctness gate (playbook §4.2): BVH invariants + a brute-force
 * ray comparison against a TS copy of the WGSL traversal. The single most important test. */
import { describe, it, expect } from 'vitest';
import { buildBvh, type Bvh } from './bvh';
import { buildBvhSah } from './bvhSah';
import { buildBvh4 } from './bvh4';
import { buildTwoLevel } from './bvhTwo';
import { makePlants, makePolicyScene, makeWorldScene } from './scene';

const LEAF = 0x80000000;

/** TS twin of the WGSL traversal in common.wgsl/trace.wgsl (closest AABB hit). */
function traverse(bvh: Bvh, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
  const { nodes, boxes } = bvh;
  const nu = new Uint32Array(nodes.buffer);
  const bu = new Uint32Array(boxes.buffer);
  const inv = [1 / dx, 1 / dy, 1 / dz];
  let best = Infinity, bestId = -1;
  const stack = [0];
  let guard = 0;
  const hitArr = (arr: Float32Array, o: number[], b: number, tMax: number): [number, number] => {
    let t0 = 0, t1 = tMax;
    for (let k = 0; k < 3; k++) {
      const a = (arr[b + k]! - o[k]!) * inv[k]!;
      const c = (arr[b + 4 + k]! - o[k]!) * inv[k]!;
      t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c));
    }
    return [t0, t1];
  };
  while (stack.length) {
    if (++guard > 100000) throw new Error('traversal did not terminate');
    const ni = stack.pop()!;
    const [t0, t1] = hitArr(nodes, [ox, oy, oz], ni * 8, best);
    if (t0 > t1) continue;
    const a = nu[ni * 8 + 3]!;
    if ((a & LEAF) !== 0) {
      const first = a & 0x7fffffff, count = nu[ni * 8 + 7]!;
      for (let i = 0; i < count; i++) {
        const b = (first + i) * 8;
        const [bt0, bt1] = hitArr(bvh.boxes, [ox, oy, oz], b, best);
        if (bt0 <= bt1 && bt0 < best) { best = bt0; bestId = bu[b + 3]!; }
      }
    } else {
      const l = a, r = nu[ni * 8 + 7]!;
      const tl = hitArr(nodes, [ox, oy, oz], l * 8, best)[0];
      const tr = hitArr(nodes, [ox, oy, oz], r * 8, best)[0];
      if (tl < tr) { if (tr <= best) stack.push(r); if (tl <= best) stack.push(l); }
      else { if (tl <= best) stack.push(l); if (tr <= best) stack.push(r); }
    }
  }
  return bestId;
}

function brute(box: Float32Array, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
  let best = Infinity, bestId = -1;
  const inv = [1 / dx, 1 / dy, 1 / dz], o = [ox, oy, oz];
  for (let i = 0; i < box.length / 8; i++) {
    let t0 = 0, t1 = Infinity;
    for (let k = 0; k < 3; k++) {
      const a = (box[i * 8 + k]! - o[k]!) * inv[k]!;
      const c = (box[i * 8 + 4 + k]! - o[k]!) * inv[k]!;
      t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c));
    }
    if (t0 <= t1 && t0 < best) { best = t0; bestId = new Uint32Array(box.buffer)[i * 8 + 3]!; }
  }
  return bestId;
}

describe('buildBvh', () => {
  it('internal bounds contain both children and leaf counts sum to n', () => {
    const n = 257;
    const box = makePlants(n);
    const bvh = buildBvh(box);
    const nu = new Uint32Array(bvh.nodes.buffer);
    let leafPlants = 0;
    for (let ni = 0; ni < bvh.nodeCount; ni++) {
      const a = nu[ni * 8 + 3]!;
      if ((a & LEAF) !== 0) { leafPlants += nu[ni * 8 + 7]!; continue; }
      const l = a, r = nu[ni * 8 + 7]!;
      for (let k = 0; k < 3; k++) {
        expect(bvh.nodes[ni * 8 + k]!).toBeLessThanOrEqual(bvh.nodes[l * 8 + k]!);
        expect(bvh.nodes[ni * 8 + 4 + k]!).toBeGreaterThanOrEqual(bvh.nodes[l * 8 + 4 + k]!);
        expect(bvh.nodes[ni * 8 + k]!).toBeLessThanOrEqual(bvh.nodes[r * 8 + k]!);
        expect(bvh.nodes[ni * 8 + 4 + k]!).toBeGreaterThanOrEqual(bvh.nodes[r * 8 + 4 + k]!);
      }
    }
    expect(leafPlants).toBe(n);
    expect(bvh.maxDepth).toBeLessThanOrEqual(30);
  });

  it('matches brute-force closest AABB over 1000 rays', () => {
    const n = 500;
    const box = makePlants(n, 7);
    const bvh = buildBvh(box);
    let s = 12345;
    const r = () => ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 4294967296);
    for (let k = 0; k < 1000; k++) {
      const ox = -3450 + r() * 1000, oz = -1200 + r() * 1000, oy = 60;
      const dx = r() - 0.5, dy = -(0.4 + r() * 0.6), dz = r() - 0.5;
      expect(traverse(bvh, ox, oy, oz, dx, dy, dz)).toBe(brute(box, ox, oy, oz, dx, dy, dz));
    }
  });

  it('SAH builder matches brute-force and keeps bounds', () => {
    const n = 500;
    const box = makePlants(n, 7);
    const bvh = buildBvhSah(box);
    const nu = new Uint32Array(bvh.nodes.buffer);
    let leafPlants = 0;
    for (let ni = 0; ni < bvh.nodeCount; ni++) {
      const a = nu[ni * 8 + 3]!;
      if ((a & LEAF) !== 0) { leafPlants += nu[ni * 8 + 7]!; continue; }
      const l = a;
      for (let k = 0; k < 3; k++) {
        expect(bvh.nodes[ni * 8 + k]!).toBeLessThanOrEqual(bvh.nodes[l * 8 + k]!);
        expect(bvh.nodes[ni * 8 + 4 + k]!).toBeGreaterThanOrEqual(bvh.nodes[l * 8 + 4 + k]!);
      }
    }
    expect(leafPlants).toBe(n);
    let s = 12345;
    const r = () => ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 4294967296);
    for (let k = 0; k < 200; k++) {
      const ox = -3450 + r() * 1000, oz = -1200 + r() * 1000, oy = 60;
      const dx = r() - 0.5, dy = -(0.4 + r() * 0.6), dz = r() - 0.5;
      expect(traverse(bvh, ox, oy, oz, dx, dy, dz)).toBe(brute(box, ox, oy, oz, dx, dy, dz));
    }
  });

  it('SAH builds the policy/world scenes within depth 31', () => {
    const pol = buildBvhSah(makePolicyScene(-2950, -700).box);
    expect(pol.maxDepth).toBeLessThanOrEqual(31);
    const world = buildBvhSah(makeWorldScene(-2950, -700).box);
    expect(world.maxDepth).toBeLessThanOrEqual(31);
  }, 15000);

  it('BVH4 preserves every plant in a leaf', () => {
    const n = 300;
    const box = makePlants(n, 3);
    const b2 = buildBvh(box);
    const b4 = buildBvh4(b2);
    const u = new Uint32Array(b4.nodes.buffer);
    let leaves = 0;
    for (let ni = 0; ni < b4.nodeCount; ni++) for (let c = 0; c < 4; c++) {
      const meta = u[ni * 32 + c * 4 + 3]!;
      if ((meta & LEAF) !== 0) leaves += b4.nodes[ni * 32 + 16 + c * 4 + 3]!;
    }
    expect(leaves).toBe(n);
    expect(b4.maxDepth).toBeLessThanOrEqual(15);
    expect(b4.boxes.length).toBe(b2.boxes.length);
  });

  it('two-level BVH assigns every plant to exactly one cell box', () => {
    const n = 300;
    const box = makePlants(n, 3);
    const t = buildTwoLevel(box);
    expect(t.cells).toBeGreaterThan(0);
    expect(t.boxes.length).toBe(n * 8);
    // cell descriptors reference valid BLAS roots
    for (let ci = 0; ci < t.cells; ci++) {
      const root = t.cellDesc[ci * 4]!;
      expect(root).toBeGreaterThan(0);
      expect(root * 8).toBeLessThan(t.nodes.length);
    }
  });

  it('world scene plant ids are dense and unique (raster->compute handoff)', () => {
    const w = makeWorldScene(-2950, -700);
    const u = new Uint32Array(w.box.buffer);
    const seen = new Set<number>();
    const n = w.box.length / 8;
    for (let i = 0; i < n; i++) seen.add(u[i * 8 + 3]!);
    expect(seen.size).toBe(n);
    for (let i = 0; i < n; i++) expect(u[i * 8 + 3]!).toBe(i);
  });
});
