/* edt.ts - vendored: the exact 2D Euclidean distance transform and a separable box
 * blur, split out of ShoreMap.ts (AGENTS.md 500-line cap). Source:
 * Humpalumps/Ultra-Water (MIT) - src/water/shoreMap.js at the pin recorded in
 * THIRD_PARTY_NOTICES.md; the algorithms are unchanged.
 *
 * Purpose: `edt2d` answers "how far (in texels) is this texel from the nearest texel
 * of the mask", which is the distance to the coastline the shore bake turns into a
 * signed distance field; `boxBlur` smooths a scalar field over the same square grid.
 * Inputs: a `Uint8Array` mask / a `Float32Array` field over `size x size`, row-major
 * in z. Outputs: squared texel distance / the blurred field, always NEW arrays - the
 * input is never mutated.
 * Invariants: O(size^2), four scratch arrays for the EDT and none per row; fully
 * deterministic (AGENTS.md). `INF` doubles as the eikonal "unreached" marker in
 * ShoreMap.ts, so it lives here and is exported.
 * How to change safely: the Felzenszwalb & Huttenlocher parabola-intersection formula
 * assumes `f` never holds NaN - one NaN poisons a whole column - so keep feeding the
 * EDT a mask (0/1) and blur only finite fields. */

/** "No site / unreached" marker, shared by the EDT and the eikonal sweep. */
export const INF = 1e20;

function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k--;
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1]! = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    d[q]! = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
  }
}

/** Squared distance (in texels) from every texel to the nearest texel where mask is true. */
export function edt2d(mask: Uint8Array, size: number): Float64Array {
  const out = new Float64Array(size * size);
  for (let i = 0; i < out.length; i++) out[i] = mask[i] ? 0 : INF;
  const f = new Float64Array(size);
  const d = new Float64Array(size);
  const v = new Int32Array(size);
  const z = new Float64Array(size + 1);
  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) f[y]! = out[y * size + x]!;
    edt1d(f, size, d, v, z);
    for (let y = 0; y < size; y++) out[y * size + x] = d[y]!;
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) f[x]! = out[y * size + x]!;
    edt1d(f, size, d, v, z);
    for (let x = 0; x < size; x++) out[y * size + x] = d[x]!;
  }
  return out;
}

/** Separable box blur, clamp-to-edge, running sums. */
export function boxBlur(src: Float32Array, size: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const dst = new Float32Array(src.length);
  const w = 2 * r + 1;
  const hi = size - 1;
  const clampi = (x: number): number => (x < 0 ? 0 : x > hi ? hi : x);
  for (let y = 0; y < size; y++) {
    const o = y * size;
    let s = 0;
    for (let i = -r; i <= r; i++) s += src[o + clampi(i)]!;
    for (let x = 0; x < size; x++) {
      tmp[o + x] = s / w;
      s += src[o + clampi(x + r + 1)]! - src[o + clampi(x - r)]!;
    }
  }
  for (let x = 0; x < size; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += tmp[clampi(i) * size + x]!;
    for (let y = 0; y < size; y++) {
      dst[y * size + x] = s / w;
      s += tmp[clampi(y + r + 1) * size + x]! - tmp[clampi(y - r) * size + x]!;
    }
  }
  return dst;
}
