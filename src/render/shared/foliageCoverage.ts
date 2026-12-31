/* foliageCoverage.ts - FW5: coverage-preserving area growth for pruned oak crowns.
 * Purpose: sqrt(1/k) growth over-covers (leaves overlap), which wastes fragment work. The
 * threejs-nanites coverage.ts/leaves.ts rule (MIT, credited in TRACKER) binary-searches the
 * survivor scale so a pruned crown covers the same silhouette as the full one. Matching the
 * silhouette means the same on-screen pixels, so pruning then saves only vertices/overdraw.
 * Inputs: the hero's leaf anchors (centre + size) and the keep fractions to calibrate.
 * Outputs: one survivor scale per fraction, consumed by the stand's crown baker.
 * Invariants: deterministic (stable per-leaf rank, no Math.random); g >= 1; the coverage
 * estimate is a high-resolution 2D projection over three axes (the crown is roughly spherical).
 * How to change safely: the caller must use the SAME rank function when it drops leaves or
 * the calibration is meaningless. RES / the search range are the only tunables. */
import type { LeafInstance } from '../veg/tree/leaves';

/** Stable per-leaf rank in [0,1). Same (seed, leaf index) always gives the same rank. */
export function leafRank(i: number, seed: number): number {
  let h = (Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(seed | 0, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const RES = 192;
type Leaf = readonly [number, number, number, number]; // x, y, z, radius

/** Occupied cells of the leaves projected onto one axis pair, at RES^2. */
function project(leaves: readonly Leaf[], axis: 0 | 1 | 2, lo: readonly number[], inv: number): number {
  const occ = new Uint8Array(RES * RES);
  const a = axis === 2 ? 0 : axis;         // first projected component
  const b = axis === 0 ? 1 : 2;            // second projected component
  for (const leaf of leaves) {
    const cx = Math.floor((leaf[a]! - lo[a]!) * inv);
    const cy = Math.floor((leaf[b]! - lo[b]!) * inv);
    const cr = Math.max(1, Math.ceil(leaf[3]! * inv));
    for (let dy = -cr; dy <= cr; dy++) {
      const py = cy + dy; if (py < 0 || py >= RES) continue;
      for (let dx = -cr; dx <= cr; dx++) {
        if (dx * dx + dy * dy > cr * cr) continue;
        const px = cx + dx; if (px < 0 || px >= RES) continue;
        occ[py * RES + px] = 1;
      }
    }
  }
  let n = 0;
  for (let i = 0; i < occ.length; i++) n += occ[i]!;
  return n;
}

function coverage(leaves: readonly Leaf[], lo: readonly number[], inv: number): number {
  return project(leaves, 0, lo, inv) + project(leaves, 1, lo, inv) + project(leaves, 2, lo, inv);
}

function bounds(items: readonly LeafInstance[]): { lo: number[]; inv: number } {
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (const it of items) {
    mnx = Math.min(mnx, it.p[0]); mny = Math.min(mny, it.p[1]); mnz = Math.min(mnz, it.p[2]);
    mxx = Math.max(mxx, it.p[0]); mxy = Math.max(mxy, it.p[1]); mxz = Math.max(mxz, it.p[2]);
  }
  const pad = 1;
  const lo = [mnx - pad, mny - pad, mnz - pad];
  const span = Math.max(mxx - mnx + 2 * pad, mxy - mny + 2 * pad, mxz - mnz + 2 * pad);
  return { lo, inv: (RES - 1) / span };
}

function leaves(items: readonly LeafInstance[], keep: number, seed: number, grow: number,
  size: (it: LeafInstance) => number): Leaf[] {
  const out: Leaf[] = [];
  for (let i = 0; i < items.length; i++) {
    if (keep < 1 && leafRank(i, seed) >= keep) continue;
    const it = items[i]!;
    out.push([it.p[0], it.p[1], it.p[2], size(it) * 0.5 * grow]);
  }
  return out;
}

/**
 * For each keep fraction k, binary-search the survivor scale g such that the projected
 * coverage matches the full crown's. Returns g aligned with `fractions`.
 */
export function calibrateGrowth(items: readonly LeafInstance[], fractions: readonly number[], seed: number,
  size: (it: LeafInstance) => number = (it) => it.size): number[] {
  if (!items.length) return fractions.map(() => 1);
  const { lo, inv } = bounds(items);
  const full = coverage(leaves(items, 1, seed, 1, size), lo, inv);
  if (full <= 0) return fractions.map(() => 1);
  return fractions.map((k) => {
    let a = 1, b = 4;
    for (let step = 0; step < 10; step++) {
      const mid = (a + b) / 2;
      const cov = coverage(leaves(items, k, seed, mid, size), lo, inv);
      if (cov < full) a = mid; else b = mid;
    }
    return (a + b) / 2;
  });
}
