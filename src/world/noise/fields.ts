/* fields.ts - fractal compositions over Simplex2: fBm, ridged multifractal,
 * domain warp. Pure functions; the Simplex2 instance carries the seed.
 * Invariants: fbm2 output stays within [-1,1] (normalised by amplitude sum);
 * ridged2 within [0,1]; warp2 offsets are bounded by +-amp so callers can
 * reason about the sampled extent.
 * How to change safely: these three define every terrain silhouette -
 * changing a formula changes all seeds at once. */
import type { Simplex2 } from './simplex';

export interface FractalOptions {
  octaves: number;
  lacunarity?: number; // default 2
  gain?: number; // default 0.5
  /** Per-octave amplitude multiplier (the field's band-limit, HEIGHT_V1
   * ridgeOctaveWeights / detailOctaveWeights). Applied to both the sample and
   * the normaliser, so the output stays in range whatever the weights are. */
  octaveWeights?: readonly number[] | undefined;
  /** TERRAIN_GUIDE R2 band-limit: per-octave LOW-PASS weight, applied to the
   * SAMPLE ONLY, never to the normaliser. That is what makes it a filter rather
   * than a re-tuning: the output is the same surface with its high band removed,
   * so a coarse lattice draws the low octaves at the height the fine one draws
   * them at. The caller derives the weights from a FIXED WAVELENGTH CUT per
   * channel (world/height/cuts.ts `cutMask`), never from the ring's index, step or
   * the camera position, so two lattices that share a border vertex compute the
   * identical float and the geomorph mix (the parent height texture) has nothing to
   * dissolve. */
  octaveFade?: readonly number[] | Float32Array | undefined;
  /** Ridged only: soft-abs epsilon (noise units). `1 - |n|` is a CREASE: its
   * second difference at the lattice is proportional to the sampling step at
   * every scale, so no octave weighting can remove the sawtooth it draws.
   * `1 - sqrt(n^2 + e^2)` bounds the crest slope by 1/e and gives each octave a
   * rounding radius of about e * its wavelength. It is applied to the raw noise
   * value before the octave weight, so the term stays `weight * g(noise)`: a
   * plain amplitude multiple of a fixed shape, which every LOD ring evaluates
   * identically (world/height/height.ts hard rule). 0 = hard crease. */
  crease?: number | undefined;
  /** Ridged only: the crease's world rounding radius floor, metres. The soft-abs
   * radius of octave o is `crease x (its wavelength)`, which shrinks with the
   * octave, so a fixed `crease` in noise units is still one lattice cell wide on a
   * coarse lattice - the sawtooth the header describes. Pass that cut's floor
   * `HEIGHT_V1.creaseMinM[cut]` (a constant per channel, so a coarse channel rounds
   * a crest over tens of metres instead of one cell) together with `creaseUnitM`
   * (metres per unit of x/y, i.e. the term's base wavelength) and octave o uses
   * max(crease, creaseMinWorldM / (its wavelength)) instead. 0 = off, which is what
   * a term with no crease uses. */
  creaseMinWorldM?: number | undefined;
  /** Metres per unit of the x/y argument; only read with creaseMinWorldM. */
  creaseUnitM?: number | undefined;
}

/** Summed octaves, normalised to [-1,1]. */
export function fbm2(n: Simplex2, x: number, y: number, opts: FractalOptions): number {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < opts.octaves; o++) {
    const w = opts.octaveWeights?.[o] ?? 1;
    sum += amp * w * (opts.octaveFade?.[o] ?? 1) * n.value(x * freq, y * freq);
    norm += amp * w;
    amp *= opts.gain ?? 0.5;
    freq *= opts.lacunarity ?? 2;
  }
  return norm > 0 ? sum / norm : 0; // every octave cut by weight: flat, no renorm
}

/** Ridged multifractal: sharp crests, [0,1]. */
export function ridged2(n: Simplex2, x: number, y: number, opts: FractalOptions): number {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  const e0 = opts.crease ?? 0;
  const minWorld = opts.creaseMinWorldM ?? 0;
  const unitM = opts.creaseUnitM ?? 1;
  const widen = minWorld > 0;
  // Soft-abs, C-infinity: sqrt(v^2+e^2) has no kink anywhere, so it adds no new
  // crease (a max(0,...) clamp did, at each ridge foot, and that kink aliased at
  // 4 m cells exactly like the crease it was meant to remove). |v| <= 1 keeps
  // r >= 0; the range [1-sqrt(1+e^2), 1-e] is rescaled so the crest still hits 1.
  const top0 = Math.sqrt(1 + e0 * e0);
  const span0 = top0 - e0;
  for (let o = 0; o < opts.octaves; o++) {
    const w = opts.octaveWeights?.[o] ?? 1;
    const f = opts.octaveFade?.[o] ?? 1;
    const v = n.value(x * freq, y * freq);
    // Octave o's wavelength is unitM / freq metres and the soft-abs radius is
    // e x that, so e = minWorld x freq / unitM pins the radius at minWorld
    // metres on every octave (PT1b: a fixed e in noise units shrinks with the
    // octave and stays one lattice cell wide on a coarse ring).
    const e = widen ? Math.max(e0, (minWorld * freq) / unitM) : e0;
    const top = widen ? Math.sqrt(1 + e * e) : top0;
    const r =
      e > 0 ? (top - Math.sqrt(v * v + e * e)) / (widen ? top - e : span0) : 1 - Math.abs(v);
    sum += amp * w * f * r * r;
    norm += amp * w;
    amp *= opts.gain ?? 0.5;
    freq *= opts.lacunarity ?? 2;
  }
  return norm > 0 ? sum / norm : 0;
}

/** Domain warp: out = [x + dx, y + dy], |d| <= amp. */
export function warp2(
  n: Simplex2,
  x: number,
  y: number,
  freq: number,
  amp: number,
  out: Float32Array | number[]
): void {
  out[0] = x + amp * n.value(x * freq + 17.31, y * freq - 5.7);
  out[1] = y + amp * n.value(x * freq - 43.9, y * freq + 29.2);
}
