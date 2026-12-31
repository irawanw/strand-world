/* elements.ts - kind-agnostic element LOD: Morton halving with coverage-measured growth,
 *   then bake the surviving pieces into one part's space as flat polygons.
 * Purpose: generalise the leaf volume rule (L7a) to ANY repeated element array. Coarser
 *   levels keep a spread subset, grow the survivors to hold projected coverage, and use a
 *   simpler outline; the result is a plain indexed mesh a renderer can draw.
 * Inputs: ElementSets + ElementTemplates + a tier. Outputs: removal levels/growth and a
 *   baked element mesh for one level. Invariants: pure, deterministic (Morton + seeded order),
 *   cumulative growth, no three.js, no kind names.
 * How to change safely: keep the coverage grid shared between build and audit so counts
 *   stay comparable; pin monotonicity in the unit tests. */
import type { ElementSet, ElementTemplate } from './types';
import type { WindAxes } from '../../shared/windAxes';

/** Flat view of every element across all sets. `order` in ElementLevels indexes this. */
export interface FlatElements {
  p: Float32Array;
  q: Float32Array;
  size: Float32Array;
  extra: Float32Array;
  tmpl: Uint16Array;
  axis: Float32Array;
  setIdx: Uint16Array;
  local: Uint32Array;
  n: number;
}

export interface ElementLevels {
  flat: FlatElements;
  /** Element ids sorted by removal level descending (a prefix keeps the longest-lived). */
  order: Uint32Array;
  /** Removal level per sorted position. */
  level: Int32Array;
  /** CUMULATIVE growth per level (index = level). */
  growth: number[];
  target: number;
  floorLevel: number;
}

export interface BakedElements {
  pos: Float32Array; nrm: Float32Array; uv: Float32Array;
  aPart: Float32Array; aAxis: Float32Array; aLight: Float32Array; aRank: Float32Array;
  idx: Uint32Array;
  count: number;
}

const DIRS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 0], [1, 0, 0], [0, 0, 1], [0.577, 0.577, 0.577]
];
const GRID = 128;

export function flattenElements(sets: readonly ElementSet[]): FlatElements {
  let n = 0;
  for (const s of sets) n += s.size.length;
  const f: FlatElements = {
    p: new Float32Array(n * 3), q: new Float32Array(n * 4), size: new Float32Array(n),
    tmpl: new Uint16Array(n), axis: new Float32Array(n), extra: new Float32Array(n * 2),
    setIdx: new Uint16Array(n), local: new Uint32Array(n), n
  };
  let w = 0;
  for (let s = 0; s < sets.length; s++) {
    const set = sets[s]!;
    for (let i = 0; i < set.size.length; i++, w++) {
      f.p.set(sub(set.p, i * 3, 3), w * 3);
      f.q.set(sub(set.q, i * 4, 4), w * 4);
      f.size[w] = set.size[i]!; f.tmpl[w] = set.tmpl[i]!; f.axis[w] = set.axis[i]!;
      f.extra.set(sub(set.extra, i * 2, 2), w * 2);
      f.setIdx[w] = s; f.local[w] = i;
    }
  }
  return f;
}

function sub(a: Float32Array, o: number, n: number): Float32Array { return a.subarray(o, o + n); }

function morton3(x: number, y: number, z: number): number {
  const spread = (n: number): number => {
    let c = Math.min(1023, Math.max(0, n | 0));
    c = (c | (c << 16)) & 0x030000ff;
    c = (c | (c << 8)) & 0x0300f00f;
    c = (c | (c << 4)) & 0x030c30c3;
    return (c | (c << 2)) & 0x09249249;
  };
  return (spread(x) | (spread(y) << 1) | (spread(z) << 2)) >>> 0;
}

function mortonOrder(p: Float32Array, ids: readonly number[]): number[] {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const i of ids) for (let k = 0; k < 3; k++) {
    mn[k] = Math.min(mn[k]!, p[i * 3 + k]!); mx[k] = Math.max(mx[k]!, p[i * 3 + k]!);
  }
  const ext = Math.max(mx[0]! - mn[0]!, mx[1]! - mn[1]!, mx[2]! - mn[2]!, 1e-6);
  const code = new Map<number, number>();
  for (const i of ids) code.set(i, morton3(
    ((p[i * 3]! - mn[0]!) / ext) * 1023,
    ((p[i * 3 + 1]! - mn[1]!) / ext) * 1023,
    ((p[i * 3 + 2]! - mn[2]!) / ext) * 1023
  ));
  return [...ids].sort((a, b) => code.get(a)! - code.get(b)!);
}

/** 2D basis + grid origin for one projection direction, shared by coverage and its audit. */
interface Projection { u: number[]; v: number[]; ox: number; oy: number; cell: number }

function projections(p: Float32Array, size: Float32Array, ids: readonly number[], maxScale: number): Projection[] {
  let cx = 0, cy = 0, cz = 0, reach = 0;
  for (const i of ids) { cx += p[i * 3]!; cy += p[i * 3 + 1]!; cz += p[i * 3 + 2]!; }
  const n = Math.max(1, ids.length); cx /= n; cy /= n; cz /= n;
  for (const i of ids) reach = Math.max(reach,
    Math.hypot(p[i * 3]! - cx, p[i * 3 + 1]! - cy, p[i * 3 + 2]! - cz) + size[i]! * maxScale);
  let avg = 0; for (const i of ids) avg += size[i]!; avg = Math.max(1e-4, avg / n);
  const cell = Math.max((2 * reach) / GRID, avg / 5);
  return DIRS.map(([dx, dy, dz]) => {
    const h = Math.abs(dy) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = [h[1]! * dz - h[2]! * dy, h[2]! * dx - h[0]! * dz, h[0]! * dy - h[1]! * dx];
    const ul = Math.hypot(...u); u[0]!/=ul; u[1]!/=ul; u[2]!/=ul;
    const v = [dy * u[2]! - dz * u[1]!, dz * u[0]! - dx * u[2]!, dx * u[1]! - dy * u[0]!];
    return { u, v, ox: cx * u[0]! + cy * u[1]! + cz * u[2]! - reach,
      oy: cx * v[0]! + cy * v[1]! + cz * v[2]! - reach, cell };
  });
}

function coverage(p: Float32Array, size: Float32Array, ids: readonly number[], scale: number,
  proj: readonly Projection[]): number {
  const mask = new Uint8Array(GRID * GRID);
  let hits = 0;
  for (const pr of proj) {
    mask.fill(0);
    for (const i of ids) {
      const r = size[i]! * scale;
      const x = (p[i * 3]! * pr.u[0]! + p[i * 3 + 1]! * pr.u[1]! + p[i * 3 + 2]! * pr.u[2]! - pr.ox!) / pr.cell!;
      const y = (p[i * 3]! * pr.v[0]! + p[i * 3 + 1]! * pr.v[1]! + p[i * 3 + 2]! * pr.v[2]! - pr.oy!) / pr.cell!;
      const rr = r / pr.cell!;
      const x0 = Math.max(0, Math.floor(x - rr)), x1 = Math.min(GRID - 1, Math.ceil(x + rr));
      const y0 = Math.max(0, Math.floor(y - rr)), y1 = Math.min(GRID - 1, Math.ceil(y + rr));
      for (let row = y0; row <= y1; row++) for (let col = x0; col <= x1; col++) {
        if ((col + 0.5 - x) ** 2 + (row + 0.5 - y) ** 2 > rr * rr) continue;
        const cellId = row * GRID + col;
        if (mask[cellId]) continue;
        mask[cellId] = 1; hits++;
      }
    }
  }
  return hits;
}

/** Build removal levels + cumulative growth for all elements. The floor rule stops thinning
 *   before growth would exceed maxGrowth, so the coarsest level keeps a valid crown. */
export function buildElementLevels(flat: FlatElements, maxGrowth: number): ElementLevels {
  const all = Array.from({ length: flat.n }, (_, i) => i);
  const stride = Math.max(1, Math.ceil(flat.n / 2000));
  const sample = all.filter((_, i) => i % stride === 0), sampleSet = new Set(sample);
  const proj = projections(flat.p, flat.size, sample, maxGrowth);
  const target = coverage(flat.p, flat.size, sample, 1, proj);
  const growth: number[] = [1];
  const level = new Int32Array(flat.n);
  let survivors = all, lvl = 0;
  while (survivors.length > 1 && lvl < 24) {
    const order = mortonOrder(flat.p, survivors);
    const keep = order.filter((_, k) => k % 2 === 0);
    const sampleKeep = keep.filter((i) => sampleSet.has(i));
    if (coverage(flat.p, flat.size, sampleKeep, maxGrowth, proj) < target) break;
    const keepSet = new Set(keep);
    for (const i of order) if (!keepSet.has(i)) level[i] = lvl;
    lvl++;
    let lo = 1, hi = maxGrowth;
    for (let it = 0; it < 12; it++) {
      const mid = (lo + hi) / 2;
      if (coverage(flat.p, flat.size, sampleKeep, mid, proj) < target) lo = mid; else hi = mid;
    }
    growth[lvl] = Math.min(lo, maxGrowth);
    survivors = keep;
  }
  for (const i of survivors) level[i] = lvl;
  const order = all.sort((a, b) => level[b]! - level[a]!);
  return { flat, order: Uint32Array.from(order), level: Int32Array.from(order, (i) => level[i]!),
    growth, target, floorLevel: lvl };
}

function rotate(q: Float32Array, o: number, x: number, y: number, z: number): [number, number, number] {
  const qx = q[o]!, qy = q[o + 1]!, qz = q[o + 2]!, qw = q[o + 3]!;
  const cx = qy * z - qz * y, cy = qz * x - qx * z, cz = qx * y - qy * x;
  return [x + 2 * (qx * cz - qy * cy + qw * cx),
    y + 2 * (qy * cx - qz * cz + qw * cy),
    z + 2 * (qz * cy - qx * cx + qw * cz)];
}

/** Bake the elements surviving at level k into flat polygons. One centre + outline fan
 *   per piece; size is the cumulative level growth times an optional continuous scale. */
export function bakeElements(levels: ElementLevels, k: number, tier: number, scale: number,
  templates: readonly ElementTemplate[], axes: WindAxes | null): BakedElements {
  const f = levels.flat, grow = (levels.growth[Math.min(k, levels.growth.length - 1)] ?? 1) * scale;
  const kept = levels.order.filter((_, j) => levels.level[j]! >= k);
  let vertices = 0, triangles = 0;
  for (const id of kept) {
    const t = templates[f.tmpl[id]!]!;
    const outline = t.outline[Math.min(tier, t.outline.length - 1)]!;
    vertices += 1 + outline.length / 2;
    triangles += outline.length / 2;
  }
  const pos = new Float32Array(vertices * 3), nrm = new Float32Array(vertices * 3);
  const uv = new Float32Array(vertices * 2), aPart = new Float32Array(vertices).fill(1);
  const aAxis = new Float32Array(vertices), aLight = new Float32Array(vertices);
  const aRank = new Float32Array(vertices), idx = new Uint32Array(triangles * 3);
  let v = 0, t = 0;
  for (const id of kept) {
    const outline = templates[f.tmpl[id]!]!.outline[Math.min(tier, templates[f.tmpl[id]!]!.outline.length - 1)]!;
    const s = f.size[id]! * grow, o = id * 4, axis = axes ? axes.nodeAxis[Math.round(f.axis[id]!)] ?? 0 : 0;
    const n = rotate(f.q, o, 0, 0, 1);
    const first = v;
    pos.set([f.p[id * 3]!, f.p[id * 3 + 1]!, f.p[id * 3 + 2]!], v * 3);
    nrm.set(n, v * 3); uv.set([0.5, 0.5], v * 2);
    aAxis[v] = axis; aLight[v] = f.extra[id * 2]!; aRank[v] = f.extra[id * 2 + 1]!;
    v++;
    for (let j = 0; j < outline.length; j += 2) {
      const r = rotate(f.q, o, outline[j]! * s, outline[j + 1]! * s, 0);
      pos.set([f.p[id * 3]! + r[0], f.p[id * 3 + 1]! + r[1], f.p[id * 3 + 2]! + r[2]], v * 3);
      nrm.set(n, v * 3); uv.set([outline[j]! / 2 + 0.5, outline[j + 1]! / 2 + 0.5], v * 2);
      aAxis[v] = axis; aLight[v] = f.extra[id * 2]!; aRank[v] = f.extra[id * 2 + 1]!;
      if (j >= 2) { idx.set([first, v - 1, v], t * 3); t++; }
      v++;
    }
    // Close the fan: the last outline point wraps back to the first.
    idx.set([first, v - 1, first + 1], t * 3); t++;
  }
  return { pos, nrm, uv, aPart, aAxis, aLight, aRank, idx, count: kept.length };
}
