/* gridSample.ts - the clamp-to-edge grid readers shared by the DEM sampler and
 * the shore band.
 * Inputs: a decoded grid (Int16 centimetres or Float32 metres), its side, the
 * texel size and the world half-span. Outputs: one interpolated value per world
 * (x, z).
 * Invariants: both map texel centres the same way
 * (`(x + halfM) / cellM - 0.5`), so a texel centre means the same world point in
 * every reader, and both clamp to the edge texel outside the window instead of
 * wrapping. Deterministic: fixed-order arithmetic, identical in browser, worker
 * and vitest.
 * How to change safely: `bicubic` in demMap.ts must keep the same texel-centre
 * mapping or the shore band and the depth field slide against the terrain. */
import { clamp } from '../../core/math';

/** Bilinear read of an Int16 grid of centimetres (the depth field is smooth, so it needs
 * no bicubic; the shore has its own monotone reader, `sampleFloat`). */
export function bilinear(
  g: Int16Array,
  n: number,
  halfM: number,
  cellM: number,
  x: number,
  z: number
): number {
  const u = clamp((x + halfM) / cellM - 0.5, 0, n - 1);
  const v = clamp((z + halfM) / cellM - 0.5, 0, n - 1);
  const i = Math.floor(u);
  const j = Math.floor(v);
  const i1 = Math.min(i + 1, n - 1);
  const j1 = Math.min(j + 1, n - 1);
  const fu = u - i;
  const fv = v - j;
  const a = g[j * n + i]!;
  const b = g[j * n + i1]!;
  const c = g[j1 * n + i]!;
  const d = g[j1 * n + i1]!;
  return a + (b - a) * fu + (c - a) * fv + (a - b - c + d) * fu * fv;
}

/** Clamp-to-edge bilinear of a Float32 grid (the shore field). Same mapping as
 * `bilinear` above, so a texel centre means the same world point in both.
 * Monotone by construction, which is why the waterline is read from it and not
 * from `bicubic`. */
export function sampleFloat(
  g: Float32Array,
  side: number,
  cellM: number,
  halfM: number,
  x: number,
  z: number
): number {
  const u = clamp((x + halfM) / cellM - 0.5, 0, side - 1);
  const v = clamp((z + halfM) / cellM - 0.5, 0, side - 1);
  const i = Math.floor(u);
  const j = Math.floor(v);
  const i1 = Math.min(i + 1, side - 1);
  const j1 = Math.min(j + 1, side - 1);
  const fu = u - i;
  const fv = v - j;
  const r0 = g[j * side + i]! + (g[j * side + i1]! - g[j * side + i]!) * fu;
  const r1 = g[j1 * side + i]! + (g[j1 * side + i1]! - g[j1 * side + i]!) * fu;
  return r0 + (r1 - r0) * fv;
}
