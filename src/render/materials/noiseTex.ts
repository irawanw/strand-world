/* noiseTex.ts - ONE tileable value-noise tile for the ground's far-meadow mottle
 * (docs/realism/R2_grass.md RL2.5c-3, ADOPT_PETALWAKE.md section 3 F).
 * Purpose: past the blade range the ground loses its texture (the band profile's |lap|
 *   falls), and the no-procedural-fragment-noise rule says the fix is a texture, not a hash
 *   stack in the shader. This bakes one 256x256 RGBA8 tile ONCE on the CPU and the ground
 *   shader samples it three times at three scales.
 * Inputs: nothing but `core/rng.rand`, so the bake is identical at every boot.
 * Outputs: `standInNoise()` - the shared DataTexture; `bakeNoisePixels()` - its raw bytes,
 *   exported for the tiling test. Channels are four unrelated fBms (4 octaves each), so the
 *   shader can mix three lookups of three different fields instead of aliasing one.
 * Layout: texel (x, y) = world metre offset (x, y) at the shader's `world.xz / NOISE_TILE_M`
 *   scale, i.e. ONE TILE SPANS NOISE_TILE_M METRES; r/g/b/a are independent fields, 8-bit
 *   UNORM, mean ~0.5 and stretched to the full byte range per channel. Octave cell counts
 *   divide SIZE, which is what makes the lattice wrap.
 * Invariants: TILEABLE - every octave's lattice wraps modulo its cell count, so the tile has
 *   no seam (a non-tiling bake prints a visible grid across the meadow; pinned by a test);
 *   created once and shared by every terrain material; NoColorSpace (data, never sRGB);
 *   RepeatWrapping + mipmaps, because the far field samples it from hundreds of metres away;
 *   NOISE_TILE_M is mirrored as a GLSL const in ground/groundUniforms.glsl - change both.
 * How to change safely: keep every cell count a divisor of SIZE and keep the modulo in
 *   `latticeValue`; changing the scale changes what the shader's `0.55 / 256` factors mean,
 *   so change NOISE_TILE_M, the GLSL const and those factors in one commit. */
import * as THREE from 'three';
import { rand } from '../../core/rng';

/** World metres covered by one tile of the texture. Mirrored in groundUniforms.glsl. */
export const NOISE_TILE_M = 256;
const SIZE = 256;
/** Octave lattice cell counts: all divide SIZE, so every lattice wraps exactly. */
const CELLS = [4, 8, 16, 32] as const;
/** Four unrelated fields, one per channel. */
const SEEDS = [0x51a7, 0x2c19, 0x7f04, 0x38e1] as const;

function latticeValue(seed: number, cells: number, i: number, j: number): number {
  return rand(seed, ((i % cells) + cells) % cells, ((j % cells) + cells) % cells);
}

/** One octave: bilinear between lattice values with smoothstep weights (value noise). */
function octave(seed: number, cells: number, out: Float32Array): void {
  const step = SIZE / cells;
  for (let y = 0; y < SIZE; y++) {
    const gy = Math.floor(y / step);
    const fy = (y - gy * step) / step;
    const ty = fy * fy * (3 - 2 * fy);
    const y0 = gy % cells;
    const y1 = (gy + 1) % cells;
    for (let x = 0; x < SIZE; x++) {
      const gx = Math.floor(x / step);
      const fx = (x - gx * step) / step;
      const tx = fx * fx * (3 - 2 * fx);
      const a = latticeValue(seed, cells, gx, y0);
      const b = latticeValue(seed, cells, gx + 1, y0);
      const c = latticeValue(seed, cells, gx, y1);
      const d = latticeValue(seed, cells, gx + 1, y1);
      out[y * SIZE + x] = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
    }
  }
}

/** 4-octave fBm into `out`, then stretched to [0, 1] so the shader's gain is the real gain. */
function fbm(seed: number, out: Float32Array, tmp: Float32Array): void {
  out.fill(0);
  let amp = 0.5;
  let norm = 0;
  for (const cells of CELLS) {
    octave(seed + cells, cells, tmp);
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + amp * (tmp[i] ?? 0);
    norm += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) / norm;
  /* Stretched to its own [0, 1]. A 4-octave smoothstep-interpolated value noise almost never
   * reaches its lattice extremes, so the raw field covers ~0.28-0.71 and the shader's
   * 0.70 + 0.62 m would deliver +-13 % instead of the +-31 % the brief asks the mottle for.
   * A linear per-channel stretch is a monotone map, so it keeps the tiling and the mean
   * (~0.5) and costs nothing at bake time. */
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of out) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = hi - lo;
  for (let i = 0; i < out.length; i++) out[i] = span > 0 ? ((out[i] ?? 0) - lo) / span : 0.5;
}

/** The tile's bytes, RGBA, row 0 at v = 0. Exported so the tiling test can look at it. */
export function bakeNoisePixels(): Uint8Array {
  const n = SIZE * SIZE;
  const out = new Uint8Array(n * 4);
  const field = new Float32Array(n);
  const tmp = new Float32Array(n);
  for (let c = 0; c < SEEDS.length; c++) {
    fbm(SEEDS[c] ?? SEEDS[0] ?? 0, field, tmp);
    for (let i = 0; i < n; i++) {
      out[i * 4 + c] = Math.round(Math.min(1, Math.max(0, field[i] ?? 0.5)) * 255);
    }
  }
  return out;
}

let shared: THREE.DataTexture | null = null;

/** The shared tile: built on first use, never twice, never disposed by a material. */
export function standInNoise(): THREE.DataTexture {
  if (shared === null) {
    const t = new THREE.DataTexture(
      bakeNoisePixels(), SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.colorSpace = THREE.NoColorSpace; // data, not art
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    shared = t;
  }
  return shared;
}
