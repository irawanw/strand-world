/* cloudNoise.ts - the baked cloud field: pure data, no three.js.
 * Purpose: one deterministic, exactly-tiling RGBA field that the sky shader
 * fetches once per pixel instead of running an fbm per pixel (the PW guide's
 * speed rule: a 3060 pays for ALU fbm at the ratio a 3 km cloud tile needs).
 * Inputs: (seed, size). `rand(seed, i, j)` from core/rng is the only randomness,
 * so the same seed gives the same clouds in every screenshot and on every box.
 * Outputs: a Uint8Array of size*size*4, and `sampleCloudBand()` - the bilinear,
 * wrapping sampler the tests use (the GPU does the same thing with mipmap
 * filtering).
 * Layout - four independent scale bands, one per channel, so the shader can
 * blend between them by ray distance with ONE fetch:
 *   R  coarse  lattice periods 2, 4, 8     -> big weather shapes
 *   G  medium  periods 8, 16, 32           -> cloud clusters
 *   B  fine    periods 32, 64, 128         -> lobes and cusps
 *   A  medium-fine, own seed, 16, 32, 64   -> decorrelated detail for the
 *        lighting taps, so self-shadowing does not just re-darken its own shape
 * Invariants: each band is periodic in both axes (lattice indices wrap at the
 * period), so the texture tiles with no seam at any `scaleM`; every band is
 * normalized to [0,1] before quantization, so `cover` means the same thing in
 * all four; a band never reads outside the tile.
 * How to change safely: the octave lists above set what "coarse" means - if you
 * change them, re-pin the values in cloudNoise.test.ts and re-shoot the sky
 * and cloud shots. Keep the periods a power of two and <= size/2, or the finest
 * octave turns into per-texel noise that no mipmap can save. */
import { hashString, rand } from '../core/rng';
import { CLOUD_V1 } from '../config/clouds';

/** One octave of a band: the value-noise lattice wraps at `period` cells around
 * the tile, which is what makes the whole field tile exactly. */
interface Octave {
  period: number;
  amp: number;
}

/** The four channel bands, one per RGBA channel. Each covers a different scale
 * range: R is the weather system (features about tile/8), B the wisps a shadow
 * edge needs, A a decorrelated detail term (different `bandSeed`) that keeps a
 * shadow from exactly copying the blob that cast it. A Record on a literal union
 * so a band index can never be out of range; keep the largest period <= size/2. */
type Band = 0 | 1 | 2 | 3;
const BAND_OCTAVES: Record<Band, readonly Octave[]> = {
  0: [{ period: 2, amp: 1 }, { period: 4, amp: 0.5 }, { period: 8, amp: 0.25 }],
  1: [{ period: 8, amp: 1 }, { period: 16, amp: 0.5 }, { period: 32, amp: 0.25 }],
  2: [{ period: 32, amp: 1 }, { period: 64, amp: 0.5 }, { period: 128, amp: 0.25 }],
  3: [{ period: 16, amp: 1 }, { period: 32, amp: 0.5 }, { period: 64, amp: 0.25 }]
};

/** C2-interpolant: zero first derivative at the cell edges, so the field has no
 * visible lattice creases (Perlin's quintic). */
function quintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Value noise in [0,1] whose lattice wraps at `period` - the tiling property. */
function periodicNoise(seed: number, x: number, y: number, period: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const wrap = (v: number): number => ((v % period) + period) % period;
  const x0 = wrap(xi);
  const x1 = wrap(xi + 1);
  const y0 = wrap(yi);
  const y1 = wrap(yi + 1);
  const n00 = rand(seed, x0, y0);
  const n10 = rand(seed, x1, y0);
  const n01 = rand(seed, x0, y1);
  const n11 = rand(seed, x1, y1);
  const fx = quintic(x - xi);
  const fy = quintic(y - yi);
  const a = n00 + (n10 - n00) * fx;
  const b = n01 + (n11 - n01) * fx;
  return a + (b - a) * fy;
}

/** Sum of this band's octaves, normalized to [0,1]. `u`/`v` are texel coords. */
function bandValue(seed: number, band: Band, u: number, v: number, size: number): number {
  let sum = 0;
  let norm = 0;
  for (const { period, amp } of BAND_OCTAVES[band]) {
    const scale = period / size;
    sum += amp * periodicNoise(seed, u * scale, v * scale, period);
    norm += amp;
  }
  return sum / norm;
}

/** Bake the RGBA field: 4 bands, one per channel, size*size texels.
 * Each band is stretched to the whole byte range, because an fbm of three
 * octaves only ever spans about [0.33,0.73]: an unstretched field would make
 * `cover` a lie (smoothstep(1-cover, ...) at cover 0.35 thresholds at 0.65 and
 * finds almost no cloud). After the stretch a band's mean sits near 0.5, which
 * is what lets `cover` read as the share of sky a sheet has.
 * One pass at boot (~120 ms for 256^2 on this box), never per frame. */
export function bakeCloudField(seed: number, size: number = CLOUD_V1.textureSize): Uint8Array {
  const field = new Uint8Array(size * size * 4);
  const tmp = new Float32Array(size * size);
  for (let band = 0; band < 4; band++) {
    // domain-separated so the bands are independent fields, not shifts of one
    const bandSeed = seed ^ hashString(`cloud.band${band}`);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < tmp.length; i++) {
      const n = bandValue(bandSeed, band as Band, i % size, Math.floor(i / size), size);
      tmp[i] = n;
      if (n < lo) lo = n;
      if (n > hi) hi = n;
    }
    const span = Math.max(hi - lo, 1e-6);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        field[i * 4 + band] = Math.round((((tmp[i] ?? 0) - lo) / span) * 255);
      }
    }
  }
  return field;
}

/** Bilinear sample of one band with wrapping, in [0,1]. `u`/`v` are continuous
 * texel coordinates (may be negative or > size: they wrap). */
export function sampleCloudBand(
  field: Uint8Array,
  size: number,
  band: number,
  u: number,
  v: number
): number {
  const wrap = (i: number): number => ((i % size) + size) % size;
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = u - x0;
  const fy = v - y0;
  const at = (x: number, y: number): number =>
    (field[(wrap(y) * size + wrap(x)) * 4 + band] ?? 255) / 255;
  const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx;
  const b = at(x0 + 1, y0 + 1) - at(x0, y0 + 1);
  return a + (at(x0, y0 + 1) + b * fx - a) * fy;
}
