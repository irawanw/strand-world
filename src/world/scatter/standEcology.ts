/* standEcology.ts - size structure of the field oaks from cohort, site and edge, not a
 * per-site coin flip. One site's draw is still the SAME position-only hash: the ecology only
 * reshapes the weights the hash is drawn over, so a page load is deterministic.
 * Inputs: a site's world XZ and its existing uniform u, the config curves, and a context
 *   (age, relief, slope, interior). Outputs: a row index into the mixed packs.
 * Invariants: pure module, no THREE, no URL, no Math.random; ?eco=0 restores the old
 *   cumulative-weight pick exactly. How to change safely: all shapes live in config. */
import { fbm2 } from '../noise/fields';
import { Simplex2 } from '../noise/simplex';
import { MacroRelief } from '../materials/relief';

export type Curves = Readonly<Record<string, readonly (readonly [number, number])[]>>;

export interface EcoCtx {
  age(x: number, z: number): number;
  relief(x: number, z: number): number;
  slopeDeg(x: number, z: number): number;
  interior(x: number, z: number): number;
}

export interface EcologyRows {
  readonly on: boolean;
  readonly keepShares: boolean;
  readonly keepSharesTarget: Readonly<Record<string, number>>;
  readonly patchM: number;
  readonly reliefSpacingM: number;
  readonly interiorR: number;
  readonly age: Curves;
  readonly relief: Curves;
  readonly slopeDeg: Curves;
  readonly interior: Curves;
}

export interface EcoRow { readonly row: { readonly size: string }; readonly weight: number }

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** Piecewise-linear curve with clamped ends; one point is a constant. */
export function curve(pts: readonly (readonly [number, number])[], x: number): number {
  if (!pts.length) return 1;
  if (pts.length === 1) return pts[0]![1];
  if (x <= pts[0]![0]) return pts[0]![1];
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i]!, [x0, y0] = pts[i - 1]!;
    if (x <= x1) return y0 + (y1 - y0) * clamp((x - x0) / Math.max(1e-9, x1 - x0), 0, 1);
  }
  return pts[pts.length - 1]![1];
}

const factor = (c: Curves, size: string, x: number): number => curve(c[size] ?? [], x);

/** The old cumulative-weight pick, kept bit-for-bit for the A/B arm. */
function hashPick(rows: readonly EcoRow[], u: number): number {
  const total = rows.reduce((a, m) => a + Math.max(0, m.weight), 0);
  let acc = 0;
  for (let i = 0; i < rows.length; i++) {
    acc += Math.max(0, rows[i]!.weight) / total;
    if (u < acc) return i;
  }
  return rows.length - 1;
}

export function ecoWeights(rows: readonly EcoRow[], eco: EcologyRows,
  ctx: EcoCtx, x: number, z: number, cal?: readonly number[]): number[] {
  const age = ctx.age(x, z), rel = ctx.relief(x, z);
  const slope = ctx.slopeDeg(x, z), interior = ctx.interior(x, z);
  return rows.map((m, i) => Math.max(0, m.weight * (cal?.[i] ?? 1) *
    factor(eco.age, m.row.size, age) * factor(eco.relief, m.row.size, rel) *
    factor(eco.slopeDeg, m.row.size, slope) * factor(eco.interior, m.row.size, interior)));
}

/** The shares the old per-site hash produces, before K3 thinning. */
export function baseShares(rows: readonly EcoRow[]): number[] {
  const total = rows.reduce((a, m) => a + Math.max(0, m.weight), 0);
  return rows.map((m) => Math.max(0, m.weight) / total);
}

/** Two feedback passes make the ecology's expected size shares equal the old
 *  mix's, so patch structure changes without changing how many of each size exist. */
export function calibrateShares(rows: readonly EcoRow[], eco: EcologyRows, ctx: EcoCtx,
  sites: readonly (readonly [number, number])[], target?: Readonly<Record<string, number>>): number[] {
  const raw = baseShares(rows);
  const want = rows.map((m) => target?.[m.row.size] ?? raw[rows.indexOf(m)]!);
  const tw = want.reduce((a, b) => a + b, 0);
  for (let i = 0; i < want.length; i++) want[i] = want[i]! / tw;
  let c = rows.map(() => 1);
  for (let pass = 0; pass < 2; pass++) {
    const sums = rows.map(() => 0);
    for (const [x, z] of sites) {
      const w = ecoWeights(rows, eco, ctx, x, z, c);
      for (let i = 0; i < sums.length; i++) sums[i] = sums[i]! + w[i]!;
    }
    const total = sums.reduce((a, b) => a + b, 0);
    c = sums.map((v, i) => total > 0 && v > 1e-12 ? want[i]! / (v / total) : 1);
  }
  return c;
}

/** The row for one site, from the same u the old per-site hash produced. */
export function ecoPick(rows: readonly EcoRow[], eco: EcologyRows, ctx: EcoCtx,
  x: number, z: number, u: number, cal?: readonly number[]): number {
  if (!eco.on) return hashPick(rows, u);
  const w = ecoWeights(rows, eco, ctx, x, z, cal), total = w.reduce((a, b) => a + b, 0);
  if (total <= 0) return hashPick(rows, u);
  let acc = 0;
  for (let i = 0; i < w.length; i++) {
    acc += w[i]! / total;
    if (u < acc) return i;
  }
  return rows.length - 1;
}

/** A stable picker for the field call site; uOf is the site's existing hash. */
export function ecoPicker(rows: readonly EcoRow[], eco: EcologyRows, ctx: EcoCtx,
  uOf: (x: number, z: number) => number, cal?: readonly number[]): (x: number, z: number) => number {
  return (x, z) => ecoPick(rows, eco, ctx, x, z, uOf(x, z), cal);
}

const ECO_SALT = 0x45434f;

/** Smooth stand age (FBM simplex, patchM wavelength), relief from the SAME landform surface
 *  the moisture field uses, and slope by central difference of the walkable height. */
export function ecologyContext(heightAt: (x: number, z: number) => number,
  seed: number, eco: EcologyRows): EcoCtx {
  const simplex = new Simplex2((seed ^ ECO_SALT) | 0);
  const relief = new MacroRelief(heightAt, eco.reliefSpacingM);
  return {
    // FBM's practical range is far narrower than [-1,1]; stretch it so the curves see
    // genuinely young and genuinely old patches instead of a flat mid-age forest.
    age: (x, z) => clamp(0.5 + fbm2(simplex, x / eco.patchM, z / eco.patchM,
      { octaves: 2, gain: 0.5 }) * 2.4, 0, 1),
    relief: (x, z) => relief.relief(x, z),
    slopeDeg: (x, z) => Math.hypot(
      (heightAt(x + 4, z) - heightAt(x - 4, z)) / 8,
      (heightAt(x, z + 4) - heightAt(x, z - 4)) / 8) * 180 / Math.PI,
    interior: () => 1
  };
}

/** One boot log of the planted size structure: shares, same-class neighbours and the
 *  medium-under-two-veryBig look the old per-site hash produced. */
export function ecologyStats(records: Float32Array, layer: Uint8Array,
  crownR: readonly number[], heights: readonly number[]): {
    shares: number[]; sameClass: number; sandwiches: number
  } {
  const n = layer.length, cls = new Uint8Array(n), shares = [0, 0, 0, 0];
  const heightClass = [6, 12, 18, 25];
  const sizeOf = heights.map((h) => heightClass.reduce((a, v, i) =>
    Math.abs(v - h) < Math.abs(heightClass[a]! - h) ? i : a, 0));
  const cell = 16, bins = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const c = sizeOf[layer[i]!] ?? 0;
    cls[i] = c;
    shares[c] = (shares[c] ?? 0) + 1;
    const k = `${Math.floor(records[i * 6]! / cell)},${Math.floor(records[i * 6 + 2]! / cell)}`;
    if (!bins.has(k)) bins.set(k, []);
    bins.get(k)!.push(i);
  }
  const near = (i: number, r: number): number[] => {
    const x = records[i * 6]!, z = records[i * 6 + 2]!, out: number[] = [];
    const ix = Math.floor(x / cell), iz = Math.floor(z / cell), span = Math.ceil(r / cell);
    for (let a = ix - span; a <= ix + span; a++) for (let b = iz - span; b <= iz + span; b++)
      for (const j of bins.get(`${a},${b}`) ?? []) {
        const dx = records[j * 6]! - x, dz = records[j * 6 + 2]! - z;
        if (dx * dx + dz * dz <= r * r) out.push(j);
      }
    return out;
  };
  let same = 0, counted = 0, sandwiches = 0;
  const med = crownR[heights.findIndex((h) => Math.abs(h - 12) < 1)] ?? 5.1;
  const vb = crownR[heights.findIndex((h) => Math.abs(h - 25) < 1)] ?? 10.7;
  for (let i = 0; i < n; i++) {
    const ns = near(i, 30);
    if (ns.length) { same += ns.filter((j) => cls[j] === cls[i]).length / ns.length; counted++; }
    if (cls[i] === 1 && near(i, 1.5 * (med + vb)).filter((j) => cls[j] === 3).length >= 2) sandwiches++;
  }
  return { shares: shares.map((v) => v / Math.max(1, n)),
    sameClass: same / Math.max(1, counted), sandwiches };
}

/** 16 m site-count grid -> local density relative to a full stand. Built once, before thinning. */
export function buildInterior(records: Float32Array, stride: number, cellM: number,
  radiusM: number, expected: number): (x: number, z: number) => number {
  const counts = new Map<string, number>();
  for (let i = 0; i < records.length / stride; i++) {
    const k = `${Math.floor(records[i * stride]! / cellM)},${Math.floor(records[i * stride + 2]! / cellM)}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const span = Math.ceil(radiusM / cellM);
  return (x, z) => {
    const ix = Math.floor(x / cellM), iz = Math.floor(z / cellM);
    let n = 0;
    for (let a = ix - span; a <= ix + span; a++) for (let b = iz - span; b <= iz + span; b++)
      n += counts.get(`${a},${b}`) ?? 0;
    return clamp(n / expected, 0, 1);
  };
}
