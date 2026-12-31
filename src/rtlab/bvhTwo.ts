/* bvhTwo.ts - two-level BVH (R1 REDO f.3): TLAS over 64 m cells, BLAS per cell.
 * Input: Box array (bmin.xyz, plant, bmax.xyz, pad). Output: a packed node buffer that
 * holds TLAS nodes first, then one BLAS per non-empty cell; a `cells` descriptor maps a
 * TLAS leaf to (blasRoot, firstBox). The trace shader walks TLAS -> BLAS, front-to-back,
 * so a ray only visits the cells it crosses (the reference's structure, also needed for R4).
 *
 * Layout (same Node as common.wgsl, 32 B): bmin.xyz + a + bmax.xyz + b.
 *   Internal: a=left, b=right. TLAS leaf: a=firstCell|0x40000000, b=count(cells in node).
 *   BLAS leaf: a=first|0x80000000, b=count. Cell descriptors are a separate array.
 * For R1-f.3 we use ONE global cell grid and a BRUTE TLAS over cell AABBs (few hundred
 * cells), with each cell's BLAS built by buildBvh on its plants.
 * How to change safely: cell size and descriptors must match traceTwo.wgsl.
 */
import { buildBvh } from './bvh';

const LEAF = 0x80000000, TLEAF = 0x40000000;

export interface TwoLevel {
  nodes: Float32Array;      // all nodes (TLAS then BLAS), node 0 = TLAS root
  boxes: Float32Array;      // reordered boxes (BLAS leaves index into this)
  cellDesc: Uint32Array;    // per TLAS leaf: [blasRoot, firstBox, count, pad]
  nodeCount: number;
  cells: number;
}

/** Copy a cell BLAS into the global node array at `off`, rewriting leaf/cardinal indices
 *  to absolute node and box offsets. */
function writeBlasNodes(nodes: Float32Array, nu: Uint32Array, off: number, first: number, b: ReturnType<typeof buildBvh>): void {
  const bu = new Uint32Array(b.nodes.buffer);
  for (let ni = 0; ni < b.nodeCount; ni++) {
    for (let k = 0; k < 8; k++) nodes[(off + ni) * 8 + k] = b.nodes[ni * 8 + k]!;
    const a0 = bu[ni * 8 + 3]!;
    nu[(off + ni) * 8 + 3] = (a0 & LEAF) !== 0 ? ((a0 & 0x7fffffff) + first) | LEAF : off + a0;
    const b0 = bu[ni * 8 + 7]!;
    nu[(off + ni) * 8 + 7] = (b0 & LEAF) !== 0 ? ((b0 & 0x7fffffff) + first) | LEAF : off + b0;
  }
}

export function buildTwoLevel(box: Float32Array, cellM = 64): TwoLevel {
  const n = box.length / 8;
  let mnx = Infinity, mnz = Infinity, mxx = -Infinity, mxz = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = (box[i * 8]! + box[i * 8 + 4]!) * 0.5, z = (box[i * 8 + 2]! + box[i * 8 + 6]!) * 0.5;
    mnx = Math.min(mnx, x); mxx = Math.max(mxx, x); mnz = Math.min(mnz, z); mxz = Math.max(mxz, z);
  }
  const cellId = new Uint32Array(n);
  const byCell = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const x = (box[i * 8]! + box[i * 8 + 4]!) * 0.5, z = (box[i * 8 + 2]! + box[i * 8 + 6]!) * 0.5;
    const cx = Math.floor((x - mnx) / cellM), cz = Math.floor((z - mnz) / cellM);
    const id = cz * 100000 + cx;
    cellId[i] = id;
    let list = byCell.get(id); if (!list) { list = []; byCell.set(id, list); }
    list.push(i);
  }
  const ids = [...byCell.keys()].filter((id) => (byCell.get(id)?.length ?? 0) > 0).sort((a, b) => a - b);
  // Build each cell BLAS on a compacted box array; record its root + first box offset.
  const compact: number[] = [];
  const cellAabb: number[] = [];
  const cellBvh: { b: ReturnType<typeof buildBvh>; first: number }[] = [];
  let nodeBudget = 0;
  for (const id of ids) {
    const list = byCell.get(id)!;
    const cb = new Float32Array(list.length * 8);
    for (let k = 0; k < list.length; k++) cb.set(box.subarray(list[k]! * 8, list[k]! * 8 + 8), k * 8);
    const b = buildBvh(cb);
    cellBvh.push({ b, first: compact.length });
    nodeBudget += b.nodeCount;
    const a = [Infinity, Infinity, Infinity], c = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < list.length; k++) for (let j = 0; j < 3; j++) {
      a[j] = Math.min(a[j]!, cb[k * 8 + j]!); c[j] = Math.max(c[j]!, cb[k * 8 + 4 + j]!);
    }
    cellAabb.push(...a, ...c);
    for (let k = 0; k < list.length; k++) compact.push(...cb.subarray(k * 8, k * 8 + 8));
  }
  // Allocate: TLAS nodes (<= 2*cells) then BLAS nodes. Rebuild BLAS writing absolute indices.
  const boxes = new Float32Array(compact);
  const totalNodes = 2 * ids.length + 2 + nodeBudget;
  const nodes = new Float32Array(totalNodes * 8), nu = new Uint32Array(nodes.buffer);
  let cursor = 2 * ids.length + 2;
  const desc = new Uint32Array(ids.length * 4);
  for (let ci = 0; ci < ids.length; ci++) {
    const list = byCell.get(ids[ci]!)!;
    const { b } = cellBvh[ci]!;
    const first = cellBvh[ci]!.first;
    const off = cursor;
    writeBlasNodes(nodes, nu, off, first, b);
    desc[ci * 4] = off; desc[ci * 4 + 1] = first; desc[ci * 4 + 2] = list.length;
    cursor += b.nodeCount;
  }
  // TLAS: one leaf per cell, AABB from cellAabb, descriptor index in a.
  let tcount = 0;
  const buildTlas = (lo: number, hi: number): number => {
    const id = tcount++;
    const a = [Infinity, Infinity, Infinity], c = [-Infinity, -Infinity, -Infinity];
    for (let i = lo; i < hi; i++) for (let k = 0; k < 3; k++) {
      a[k] = Math.min(a[k]!, cellAabb[i * 6 + k]!); c[k] = Math.max(c[k]!, cellAabb[i * 6 + 3 + k]!);
    }
    nodes.set(a, id * 8); nodes.set(c, id * 8 + 4);
    if (hi - lo === 1) { nu[id * 8 + 3] = lo | TLEAF; nu[id * 8 + 7] = 1; return id; }
    const mid = (lo + hi) >> 1;
    const L = buildTlas(lo, mid), R = buildTlas(mid, hi);
    nu[id * 8 + 3] = L; nu[id * 8 + 7] = R;
    return id;
  };
  if (ids.length) buildTlas(0, ids.length);
  return { nodes: nodes.subarray(0, cursor * 8), boxes, cellDesc: desc, nodeCount: cursor, cells: ids.length };
}
