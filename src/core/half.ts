/* half.ts - IEEE 754 binary16 (half float) conversion, the format every
 * RGBA16F texture this project uploads uses.
 * Purpose: WebGL2 uploads HALF_FLOAT data as raw Uint16 bits, so anything that
 * fills a `DataTexture(..., HalfFloatType)` must encode halves itself; and a test
 * or a seam check that reads such a buffer back needs the inverse.
 * Inputs: float32-representable numbers in / out of `floatToHalf`.
 * Outputs: 16-bit field values (0..65535) and their float values.
 * Why half: RGBA16F is core AND linear-filterable in WebGL2, while RGBA16 UNorm
 * needs EXT_texture_norm16 (missing on many browsers, where the upload reads as
 * garbage) and RGBA32F is not filterable without OES_texture_float_linear.
 * 11 mantissa bits is finer than any seam gate here.
 * Invariants: `floatToHalf` truncates (round-to-zero) - never a tie-breaking
 * round - and maps overflow to infinity and underflow to signed zero, matching
 * what the terrain's normal tiles and the grass atlas were built with;
 * `halfToFloat(floatToHalf(v)) === v` for every float32 inside the half range.
 * How to change safely: this used to be a private helper in workers/terrainJob;
 * keep both directions here so no second copy can drift. */

const f32 = new Float32Array(1);
const i32 = new Int32Array(f32.buffer);

/** Half-float bits of `v` (biased = the float exponent rebased onto the half
 * exponent field; no NaN payload, no ties - both callers clamp first). */
export function floatToHalf(v: number): number {
  f32[0] = v;
  const x = i32[0]!;
  const sign = (x >>> 16) & 0x8000;
  const biased = ((x >>> 23) & 0xff) - 127 + 15;
  const mant = x & 0x7fffff;
  if (((x >>> 23) & 0xff) === 0xff) return sign | 0x7c00 | (mant !== 0 ? 0x200 : 0);
  if (biased >= 0x1f) return sign | 0x7c00; // overflow -> infinity
  if (biased > 0) return sign | (biased << 10) | (mant >>> 13);
  // subnormal half: field = 1.m * 2^(biased + 9), with m23 = 1.m * 2^23
  if (biased >= -9) return sign | ((mant | 0x800000) >>> (14 - biased));
  return sign; // underflow -> signed zero
}

/** The float value of one half-float field (the exact inverse of the encoding
 * above, including the subnormal and infinity cases). */
export function halfToFloat(raw: number): number {
  const sign = (raw & 0x8000) !== 0 ? -1 : 1;
  const exp = (raw >>> 10) & 0x1f;
  const mant = raw & 0x3ff;
  if (exp === 0) return sign * (mant / 1024) * 2 ** -14;
  if (exp === 0x1f) return mant !== 0 ? NaN : sign * Infinity;
  return sign * (1 + mant / 1024) * 2 ** (exp - 15);
}
