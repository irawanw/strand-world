/* sunShade.ts - where hills and gully ribs keep the sun off the ground.
 * Purpose: the shadow passes of the frame end a few hundred metres out; a mountain's own shadow is kilometres long.
 * Inputs: survey heights of the fine window (m x m), its gullies (one byte a cell, rills.ts), the unit vector to the sun.
 * Outputs: rillPicture -> two bytes a gully cell for the GPU: depth, shade (0 = full sun, 255 = none).
 * Method: one sweep away from the sun. The height up to which the air is dark is carried from row to row: it falls with
 *   the sun's slope and is lifted again by every crest. Cost is one visit a cell, however long the shadows are.
 * Invariants: pure; runs in the ground worker. A low sun is held at LOWEST, so nothing is dark for ever.
 * How to change safely: the picture's layout is read by render/tsl/landLookTsl.ts. */
import { RILL_GRID, RILL_STEP_M } from './rills';

const LOWEST = 0.035;
/** Dark this far over a point = full shade, metres. */
const EDGE_M = 1.6;

/** Cubic B-spline of a row of `m` texels, `per` points a texel: no facets that would throw shadows of their own. */
function weights(m: number, n: number, per: number): { at: Int32Array; w: Float32Array } {
  const at = new Int32Array(n * 4), w = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / per - 0.5, a = Math.floor(u), t = u - a, s = 1 - t;
    w.set([s ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (3 * s ** 3 - 6 * s * s + 4) / 6, t ** 3 / 6], i * 4);
    for (let q = 0; q < 4; q++) at[i * 4 + q] = Math.min(m - 1, Math.max(0, a - 1 + q));
  }
  return { at, w };
}
function heights(h: Float32Array, m: number, cells: Uint8Array): Float32Array {
  const n = RILL_GRID.n, { at, w } = weights(m, n, n / m), rows = new Float32Array(n * m), out = new Float32Array(n * n);
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    const k = i * 4, r = j * m;
    rows[j * n + i] = h[r + at[k]!]! * w[k]! + h[r + at[k + 1]!]! * w[k + 1]! + h[r + at[k + 2]!]! * w[k + 2]! + h[r + at[k + 3]!]! * w[k + 3]!;
  }
  for (let j = 0; j < n; j++) {
    const k = j * 4, a = at[k]! * n, b = at[k + 1]! * n, c = at[k + 2]! * n, d = at[k + 3]! * n, [p, q, r, s] = [w[k]!, w[k + 1]!, w[k + 2]!, w[k + 3]!];
    for (let i = 0, o = j * n; i < n; i++, o++) out[o] = rows[a + i]! * p + rows[b + i]! * q + rows[c + i]! * r + rows[d + i]! * s - cells[o]! * RILL_STEP_M;
  }
  return out;
}

export type Sun = readonly [number, number, number];

/** Depth and shade, interleaved. `sun` null = no shade yet. */
export function rillPicture(h: Float32Array, m: number, cells: Uint8Array, sun: Sun | null): Uint8Array {
  const n = RILL_GRID.n, out = new Uint8Array(n * n * 2);
  for (let k = 0; k < cells.length; k++) out[k * 2] = cells[k]!;
  const flat = sun ? Math.hypot(sun[0], sun[2]) : 0;
  if (!sun || sun[1] <= 0 || flat < 1e-3) return out;
  const g = heights(h, m, cells), x = sun[0] / flat, z = sun[2] / flat, byX = Math.abs(x) >= Math.abs(z);
  // lines across the sun's way, from its side on; each looks back along the ray at the line before
  const major = byX ? x : z, lean = (byX ? z : x) / Math.abs(major), drop = RILL_GRID.cellM / Math.abs(major) * Math.max(LOWEST, sun[1] / flat);
  const along = byX ? 1 : n, across = byX ? n : 1, shift = Math.floor(lean), t = lean - shift;
  let was = new Float32Array(n).fill(-1e6), now = new Float32Array(n);
  for (let q = 0; q < n; q++) {
    const line = (major > 0 ? n - 1 - q : q) * along;
    for (let i = 0; i < n; i++) {
      const a = Math.min(n - 1, Math.max(0, i + shift)), b = Math.min(n - 1, a + 1), dark = was[a]! * (1 - t) + was[b]! * t - drop;
      const k = line + i * across, own = g[k]!, d = (dark - own) / EDGE_M;
      if (d > 0) out[k * 2 + 1] = d >= 1 ? 255 : Math.round(255 * d);
      now[i] = dark > own ? dark : own;
    }
    [was, now] = [now, was];
  }
  return out;
}
