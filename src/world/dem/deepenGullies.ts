/* deepenGullies.ts - cut the survey's OWN gullies deeper, once, at load.
 * Purpose (user 12-30): gullies that are "more random, not even spread, not all slopes"
 * and real bumps up close. A generated pattern always repeats somewhere; the 15.6 m
 * survey already holds this fjord's real gullies, only softened by its grid. This is an
 * unsharp mask on slopes: detail = height - its ~140 m mean, added back with a gain.
 * Inputs: the raw SDEM grid (metres), its cell and sea level, config/ground/erosion.ts
 * GULLY_DEEPEN_V1 / EROSION_V1. Output: the new grid. Small generated branches
 * (height/erosion.ts) are added only where the real slope is already gullied. They are
 * stored here, not evaluated per height call: per call they doubled the macro bake
 * (+4 s of load) and halved the walk fps on gullied slopes (measured 12-30).
 * Invariants: pure, fixed-order; untouched on ground flatter than `slope[0]` and below
 * `footM`, so shores, valley floors and plateaus keep the measured height. Runs ONCE on
 * the main thread (demMap.ts prepareDem), so every worker decodes the same bytes.
 * How to change safely: `cut` deepens the gullies, `raise` lifts the ribs between them
 * (keep it low: a raised rim turns jagged); bump WORLD_VERSION, re-shoot the hills. */
import { smoothstep } from '../../core/math';
import { EROSION_V1, type ErosionTuning, type GullyDeepenTuning } from '../../config/ground/erosion';
import { erosionAt, type ErosionOut } from '../height/erosion';

/** The survey is one fixed place, so its branches do not follow the world seed. */
const BRANCH_SEED = 0x51ab;

/** Separable box mean of radius `r` texels, clamped edges, running sums. */
export function boxMean(src: Float32Array, n: number, r: number): Float32Array {
  const pass = (g: Float32Array, step: number, line: number): Float32Array => {
    const out = new Float32Array(n * n);
    for (let l = 0; l < n; l++) {
      const o = l * line;
      const at = (i: number): number => g[o + Math.min(n - 1, Math.max(0, i)) * step]!;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < n; i++) {
        out[o + i * step] = sum / (2 * r + 1);
        sum += at(i + r + 1) - at(i - r);
      }
    }
    return out;
  };
  return pass(pass(src, 1, n), n, 1);
}

export function deepenGullies(
  level0M: Float32Array,
  n: number,
  cellM: number,
  seaLevelM: number,
  t: GullyDeepenTuning,
  e: ErosionTuning = EROSION_V1,
  /** This grid's first texel in the frame's own texel count: branches follow the ground, not the window. */
  i0 = 0,
  j0 = 0
): Float32Array {
  const mean = boxMean(boxMean(level0M, n, t.meanTexels), n, t.meanTexels);
  const out = level0M.slice();
  const size = new Float32Array(n * n);
  for (let j = 1; j < n - 1; j++) {
    for (let i = 1; i < n - 1; i++) {
      const k = j * n + i;
      const above = level0M[k]! - seaLevelM;
      if (above <= t.footM[0]) continue;
      const slope = Math.hypot(mean[k + 1]! - mean[k - 1]!, mean[k + n]! - mean[k - n]!) / (2 * cellM);
      const gate = smoothstep(t.slope[0], t.slope[1], slope) * smoothstep(t.footM[0], t.footM[1], above);
      const d = (level0M[k]! - mean[k]!) * gate;
      const cap = d < 0 ? t.maxCutM : t.maxRaiseM;
      out[k] = level0M[k]! + cap * Math.tanh((d * (d < 0 ? t.cut : t.raise)) / cap);
      size[k] = Math.abs(d);
    }
  }
  const rough = boxMean(boxMean(size, n, t.roughTexels), n, t.roughTexels);
  // small branches (height/erosion.ts), only around slopes the survey shows gullied;
  // slopes are read off `mean`, so they do not depend on the order texels are written
  if (!e.on) return out;
  const er: ErosionOut = { dh: 0, ridge: 0 };
  for (let j = 1; j < n - 1; j++) {
    for (let i = 1; i < n - 1; i++) {
      const k = j * n + i;
      const w = smoothstep(t.roughM[0], t.roughM[1], rough[k]!);
      if (w <= 0.01) continue;
      const gx = (mean[k + 1]! - mean[k - 1]!) / (2 * cellM);
      const gz = (mean[k + n]! - mean[k - n]!) / (2 * cellM);
      out[k] = out[k]! + w * erosionAt((i0 + i) * cellM, (j0 + j) * cellM, level0M[k]! - seaLevelM, gx, gz, e.octaves, e, BRANCH_SEED, er).dh;
    }
  }
  return out;
}
