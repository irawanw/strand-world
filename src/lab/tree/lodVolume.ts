/* lodVolume.ts - OAK3-LOD L7a: volume-preserving stochastic leaf LOD, ported from
 * github.com/VictorZakharov/threejs-nanites (MIT, head cde2f4d) src/nanite-lib/dag/leaves.ts +
 * coverage.ts, adapted to our WebGL instanced leaves. The leaf cards are reduced by halving in
 * MORTON order (survivors stay spread out); each leaf gets a removal level L_i. A coarser level
 * GROWS its kept cards about their own centre by a scale MEASURED with a projected-coverage
 * binary search (sqrt over-covers -> washed crown), never from the stem base. OUR no-pop addition:
 * a continuous level lambda(d) from the tau=1px error rule; leaves with L_i < floor(lambda) are
 * gone, the floor-level leaves shrink over fract(lambda), survivor scale = mix of level scales.
 * Invariants: pure, deterministic (core/rng + Morton), distance-only lambda (orbit changes nothing).
 * How to change safely: keep GROWTH/levels in step with nanites; unit tests pin monotonicity. */
import type { LeafInstance } from '../../render/veg/tree/leaves';
import { TREE3D_V1 } from '../../lod/tree3d';

export interface LeafLevels {
  /** Leaves sorted by removal level DESCENDING, so a prefix keeps the longest-surviving ones. */
  sorted: LeafInstance[];
  /** Removal level per sorted leaf (0 = removed first). */
  level: Int32Array;
  /** CUMULATIVE growth per level (index = level): the scale that restores `target` for the
   *  leaves surviving at that level. Cumulative, not per-halving - see buildLeafLevels. */
  growth: number[];
  /** Coverage of ALL leaves at scale 1. The invariant every level has to restore. */
  target: number;
  /** Coarsest level that still restores the target under MAX_GROWTH; lambda never passes it. */
  floorLevel: number;
  /** Screen-error-derived level at distance d (continuous). */
  lambda(d: number, sizeScale: number): number;
}

const DIRS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 0], [1, 0, 0], [0, 0, 1], [0.577, 0.577, 0.577]
];
const GRID = 128;
/** ez-tree / nanites both stop near 1.3x per level; the brief caps the balloon at 2.5. */
const MAX_GROWTH = 2.5;
const MAX_LEVELS = 24;

function morton3(x: number, y: number, z: number): number {
  const part = (v: number): number => {
    v = Math.min(1023, Math.max(0, v | 0));
    v = (v | (v << 16)) & 0x030000ff;
    v = (v | (v << 8)) & 0x0300f00f;
    v = (v | (v << 4)) & 0x030c30c3;
    v = (v | (v << 2)) & 0x09249249;
    return v;
  };
  return (part(x) | (part(y) << 1) | (part(z) << 2)) >>> 0;
}

/** Morton-sort indices by leaf position (locality-preserving, so kept leaves stay spread). */
function mortonOrder(items: readonly LeafInstance[], ids: readonly number[]): number[] {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const i of ids) { const p = items[i]!.p;
    for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k]!, p[k]!); mx[k] = Math.max(mx[k]!, p[k]!); } }
  const ext = Math.max(mx[0]! - mn[0]!, mx[1]! - mn[1]!, mx[2]! - mn[2]!, 1e-6);
  const code = new Map<number, number>();
  for (const i of ids) { const p = items[i]!.p;
    code.set(i, morton3(((p[0]! - mn[0]!) / ext) * 1023, ((p[1]! - mn[1]!) / ext) * 1023, ((p[2]! - mn[2]!) / ext) * 1023)); }
  return [...ids].sort((a, b) => code.get(a)! - code.get(b)!);
}

/** Projected opaque coverage: count grid cells a set of growing leaf-discs touches from 4 dirs,
 *  overlaps once. This is nanites coverage.ts's grid+dirs idea with a disc per card (the leaf's
 *  projected size); the mask shape is not needed to measure the OVERLAP effect (sqrt over-covers). */
function coverage(items: readonly LeafInstance[], ids: readonly number[], scale: number,
  cell: number, origin: number[][]): number {
  const cells = new Uint8Array(GRID * GRID);
  let total = 0;
  for (let d = 0; d < DIRS.length; d++) {
    cells.fill(0); const [dx, dy, dz] = DIRS[d]!;
    const h = Math.abs(dy) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u: [number, number, number] = [h[1]! * dz - h[2]! * dy, h[2]! * dx - h[0]! * dz, h[0]! * dy - h[1]! * dx];
    const ul = Math.hypot(...u); u[0] /= ul; u[1] /= ul; u[2] /= ul;
    const v: [number, number, number] = [dy * u[2]! - dz * u[1]!, dz * u[0]! - dx * u[2]!, dx * u[1]! - dy * u[0]!];
    const [ox, oy] = origin[d]!;
    for (const i of ids) {
      const p = items[i]!.p, r = (items[i]!.size ?? 0.1) * scale;
      const x = (p[0]! * u[0]! + p[1]! * u[1]! + p[2]! * u[2]! - ox!) / cell;
      const y = (p[0]! * v[0]! + p[1]! * v[1]! + p[2]! * v[2]! - oy!) / cell;
      const rr = r / cell;
      const x0 = Math.max(0, Math.floor(x - rr)), x1 = Math.min(GRID - 1, Math.ceil(x + rr));
      const y0 = Math.max(0, Math.floor(y - rr)), y1 = Math.min(GRID - 1, Math.ceil(y + rr));
      for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) {
        if ((gx + 0.5 - x) ** 2 + (gy + 0.5 - y) ** 2 > rr * rr) continue;
        const c = gy * GRID + gx; if (cells[c]) continue; cells[c] = 1; total++;
      }
    }
  }
  return total;
}

function gridFor(items: readonly LeafInstance[], ids: readonly number[], maxScale: number): { cell: number; origin: number[][] } {
  let cx = 0, cy = 0, cz = 0, reach = 0;
  for (const i of ids) { const p = items[i]!.p; cx += p[0]; cy += p[1]; cz += p[2]; }
  const n = Math.max(1, ids.length); cx /= n; cy /= n; cz /= n;
  for (const i of ids) { const p = items[i]!.p;
    reach = Math.max(reach, Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz) + (items[i]!.size ?? 0.1) * maxScale); }
  // CELLS_PER_CARD=5 like nanites coverage.ts: a card spans ~5 cells, so the mask's shape
  // (here the overlap pattern) is resolved and the grid does not saturate for dense crowns.
  let avgSize = 0; for (const i of ids) avgSize += (items[i]!.size ?? 0.1); avgSize = Math.max(1e-4, avgSize / Math.max(1, ids.length));
  const cell = Math.max((2 * reach) / GRID, avgSize / 5), origin: number[][] = [];
  for (const [dx, dy, dz] of DIRS) {
    const h = Math.abs(dy) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u: [number, number, number] = [h[1]! * dz - h[2]! * dy, h[2]! * dx - h[0]! * dz, h[0]! * dy - h[1]! * dx];
    const ul = Math.hypot(...u); u[0] /= ul; u[1] /= ul; u[2] /= ul;
    const v: [number, number, number] = [dy * u[2]! - dz * u[1]!, dz * u[0]! - dx * u[2]!, dx * u[1]! - dy * u[0]!];
    origin.push([cx * u[0] + cy * u[1] + cz * u[2] - reach, cx * v[0] + cy * v[1] + cz * v[2] - reach]);
  }
  return { cell, origin };
}

/** Build the removal levels and measured per-level growth for one tree's leaves.
 *  Review fixes (17:25):
 *  1. growth is CUMULATIVE: `target` is measured ONCE, from every leaf at scale 1, and each level
 *     searches the scale of its own survivor set against that same target. Before, each level was
 *     measured only against the previous level's set, so level 3 grew its 1/8 crown by ~1.3
 *     instead of g1*g2*g3 and the far crown thinned - the volume bug the user reported.
 *  2. ONE grid for every count (built with MAX_GROWTH), because `reach`, and so `cell`, used to
 *     change with the candidate scale, which made target and candidate counts incomparable.
 *  A level whose survivors cannot restore the target even at MAX_GROWTH is not built at all: the
 *  level before it becomes the floor and lambda clamps there, so the far crown keeps that count. */
export function buildLeafLevels(items: readonly LeafInstance[]): LeafLevels {
  const level = new Int32Array(items.length);
  const all = items.map((_, i) => i); // indices into items
  // A single SOTM oak has ~1M leaves; measuring coverage on all of them saturates any grid
  // (every cell covered), so growth collapses to 1 and the far crown goes see-through. Measure
  // on an even SAMPLE (~2000 leaves, like nanites' per-group measurement) instead: the same
  // grid then resolves the overlap that makes sqrt(2) over-cover.
  const stride = Math.max(1, Math.ceil(all.length / 2000));
  const sample = all.filter((_, i) => i % stride === 0), sampleSet = new Set(sample);
  const grid = gridFor(items, sample, MAX_GROWTH);
  const target = coverage(items, sample, 1, grid.cell, grid.origin);
  const growth: number[] = [1];
  let survivors = all;
  let lvl = 0;
  while (survivors.length > 1 && lvl < MAX_LEVELS) {
    const order = mortonOrder(items, survivors);
    const keep = order.filter((_, k) => k % 2 === 0);
    // The floor rule: coarser than this, growth would have to exceed MAX_GROWTH and the leaves
    // would balloon, so we stop thinning instead (the far crown keeps this leaf count).
    const sampleKeep = keep.filter((i) => sampleSet.has(i));
    if (coverage(items, sampleKeep, MAX_GROWTH, grid.cell, grid.origin) < target) break;
    const keepSet = new Set(keep);
    for (const i of order) if (!keepSet.has(i)) level[i] = lvl;
    lvl++;
    // Binary-search the smallest scale whose coverage reaches the target; the search is on the
    // ONE grid, so the counts are comparable. growth[lvl] is the whole-tree compensation.
    let lo = 1, hi = MAX_GROWTH;
    for (let it = 0; it < 12; it++) {
      const mid = (lo + hi) / 2;
      if (coverage(items, sampleKeep, mid, grid.cell, grid.origin) < target) lo = mid; else hi = mid;
    }
    growth[lvl] = Math.min(lo, MAX_GROWTH);
    survivors = keep;
  }
  for (const i of survivors) level[i] = lvl; // the floor set is never removed
  const sortedIdx = items.map((_, i) => i).sort((a, b) => level[b]! - level[a]!);
  return {
    sorted: sortedIdx.map((i) => items[i]!),
    level: Int32Array.from(sortedIdx, (i) => level[i]!),
    growth,
    target,
    floorLevel: lvl,
    lambda: (d: number, sizeScale: number): number => {
      const s = Math.max(0.25, sizeScale);
      const full = TREE3D_V1.fullM * s;
      if (d <= full) return 0;
      // LEVELS_PER_OCTAVE * log2(d/full): a continuous stand-in for the tau=1px rule (the leaf's
      // screen error halves every level, so the error stays ~1px per distance octave). 1.4 comes
      // from ez-tree's measured anchor: ~1.3x growth per level needed at 100 m for a 12 m oak,
      // i.e. ~1.4 levels per octave keeps a few hundred leaves at 1 km (the brief's floor).
      return Math.min(lvl, 1.4 * Math.log2(d / full));
    }
  };
}

/** Projected coverage of the leaves surviving at a level, grown by `scale`. Same grid as the
 *  build, so it is comparable to `target` (used by the unit tests and by tools that audit LOD). */
export function levelCoverage(ll: LeafLevels, atLevel: number, scale: number): number {
  const ids = ll.sorted.map((_, i) => i).filter((i) => ll.level[i]! >= atLevel);
  const grid = gridFor(ll.sorted, ll.sorted.map((_, i) => i), MAX_GROWTH);
  return coverage(ll.sorted, ids, scale, grid.cell, grid.origin);
}

/** instanceCount prefix for a continuous level: leaves with L_i >= floor(lambda) survive. */
export function levelCount(ll: LeafLevels, lambda: number): number {
  const fl = Math.floor(lambda);
  let lo = 0, hi = ll.sorted.length; // level is sorted descending
  while (lo < hi) { const m = (lo + hi) >> 1; if (ll.level[m]! >= fl) lo = m + 1; else hi = m; }
  return lo;
}

/** Review fix 3: the kept fraction the shader mixes the leaf colour by. The plain
 *  levelCount/N steps by a whole level when lambda crosses an integer (the shrinking floor level
 *  counts as kept right up to the moment it vanishes), which popped the contrast. Interpolating
 *  the two integer-level counts by (1 - fract) is continuous: as lambda -> k from below it tends
 *  to count(k)/N, which is exactly its value at lambda = k. */
export function levelKeptFraction(ll: LeafLevels, lambda: number): number {
  const fl = Math.floor(lambda), fr = lambda - fl;
  const coarse = levelCount(ll, fl + 1), fine = levelCount(ll, fl);
  return (coarse + (1 - fr) * (fine - coarse)) / Math.max(1, ll.sorted.length);
}

/** The growth scale for a survivor at continuous lambda: mix of floor and ceil level scales.
 *  RENDER_CAL: the coverage search uses a DISC per card, which has more opaque area than the
 *  actual 4-tri blade; the measured growth therefore over-covers by ~6 % on the real canvas
 *  (telephoto gate: +4.9 % at 90 m, +7.2 % at 1000 m). Scale only the growth ABOVE 1 by 0.94,
 *  so level 0 (every leaf, scale 1) is untouched and near coverage stays exact. */
const RENDER_CAL = 0.93;
export function levelScale(ll: LeafLevels, lambda: number): number {
  const fl = Math.min(ll.growth.length - 1, Math.floor(lambda)), fr = lambda - Math.floor(lambda);
  const a = ll.growth[fl] ?? 1, b = ll.growth[Math.min(fl + 1, ll.growth.length - 1)] ?? a;
  return 1 + (a + (b - a) * fr - 1) * RENDER_CAL;
}
