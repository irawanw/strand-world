/* barkBake.ts - the OAK1 LAB's oak bark, baked ONCE into typed arrays (L4).
 * Purpose: replace ez-tree's 1 k oak JPEGs on the lab tree with a map that reads like
 *   an ENGLISH oak (refs 4/5 in strand_refs/oak_1115, and ref10/ref11 on the bare
 *   trunk): deep VERTICAL FURROWS, blocky PLATES between them, grey-BROWN overall, and
 *   grey-green LICHEN patches on the ridges. All of it is generated here, once, in a
 *   worker - the brief's "NO per-frame procedural noise in shaders" (F3 measured 5.5 ms
 *   for that), so the shader keeps only four texture fetches it already had.
 * Inputs: an `OakBarkBake` row (config/barkOak.ts) - every frequency, colour and weight
 *   lives there, nothing is hard-coded here.
 * Outputs: four RGBA8 arrays at size^2 - albedo (sRGB bytes), tangent-space normal,
 *   roughness in .r, AO in .r. All four are SEAMLESS in both directions: every noise
 *   lattice wraps on an INTEGER number of cycles across the texture, so the map tiles
 *   around a trunk with no seam and no pinch.
 * Invariants: pure functions, no three.js, no DOM, no Date, no Math.random - the same
 *   row gives the same bytes in the worker and in a Node test (golden honesty), and the
 *   file imports cleanly in Node.
 * How to change safely: keep every noise period an integer cycle count; keep the
 *   functions pure; do not move any of this into a shader or a per-frame path. */
import type { OakBarkBake } from '../../config/barkOak';

export interface BarkMaps {
  albedo: Uint8Array;
  normal: Uint8Array;
  rough: Uint8Array;
  ao: Uint8Array;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const byte = (v: number): number => Math.round(clamp01(v) * 255);

/** Integer hash -> [0,1]. Same arithmetic in the worker and in Node, so the bytes are
 * the bytes. */
function hash(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1274126177) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Tileable value noise. `u`,`v` are texture coordinates in [0,1); `px`,`py` are the
 * number of lattice cells across the texture and MUST be integers - that is what makes
 * the field wrap: the lattice index is taken modulo the period. */
export function vnoise(u: number, v: number, px: number, py: number, seed: number): number {
  const x0 = Math.floor(u * px), y0 = Math.floor(v * py);
  const fx = u * px - x0, fy = v * py - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const xa = ((x0 % px) + px) % px, xb = (x0 + 1) % px;
  const ya = ((y0 % py) + py) % py, yb = (y0 + 1) % py;
  const h00 = hash(xa, ya, seed), h10 = hash(xb, ya, seed);
  const h01 = hash(xa, yb, seed), h11 = hash(xb, yb, seed);
  return mix(mix(h00, h10, sx), mix(h01, h11, sx), sy);
}

/** Ridged noise: the valley of the noise turned into a sharp ridge line. Oak furrows
 * are V-shaped, not sinusoidal, so the ridged form is what reads as a crack. */
function ridged(u: number, v: number, px: number, py: number, seed: number): number {
  return 1 - Math.abs(2 * vnoise(u, v, px, py, seed) - 1);
}

/** Sum of ridged octaves. Each octave doubles an INTEGER period, so the sum still
 * tiles; `gain` falls off per octave like a real bark profile (few big cracks, many
 * small ones). */
function ridgedFbm(u: number, v: number, px: number, py: number, oct: number, seed: number): number {
  let sum = 0, amp = 1, norm = 0, cx = px, cy = py;
  for (let i = 0; i < oct; i++) {
    sum += amp * ridged(u, v, cx, cy, seed + i * 101);
    norm += amp;
    amp *= 0.52;
    cx *= 2;
    cy *= 2;
  }
  return sum / (norm || 1);
}

/** How far a furrow wanders sideways at this point, in texture units. A straight
 * vertical crack reads as a scratch; ref10's furrows meander along the trunk. */
function furrowWarp(u: number, v: number, o: OakBarkBake): number {
  const [fx, fy, warp] = o.furrow;
  return (vnoise(u, v, Math.max(1, Math.round(fy / 2)), Math.max(1, Math.round(fy / 3)), o.seed + 71) - 0.5) * warp / fx;
}

/** The blocky plates: coarse noise, quantised into `steps` levels. Quantising (rather
 * than smoothing) is what makes the bark read as separate slabs of dead plate with a
 * hard edge between them, which is ref5's mature-English-oak surface. */
function plates(u: number, v: number, o: OakBarkBake): number {
  const [px, py, steps] = o.plates;
  const n = vnoise(u, v, px, py, o.seed + 311);
  return Math.floor(n * steps) / (steps - 1);
}

/** Lichen: a smooth, generous blob field, thresholded so it comes in PATCHES with a
 * soft but definite edge (ref4: grey-green crusts, not a uniform wash). Exported so
 * the test can count the coverage instead of guessing it from the colour bytes. */
export function lichenAt(u: number, v: number, o: OakBarkBake): number {
  const [px, py, thr] = o.lichen;
  const n = 0.62 * vnoise(u, v, px, py, o.seed + 977) + 0.38 * vnoise(u, v, px * 2, py * 2, o.seed + 1237);
  return clamp01((n - thr) / (thr > 0 ? 0.22 : 1));
}

/** One bark height: furrows (stretched hard vertically - `fy` is a third of `fx`) plus
 * plates plus fine scaly ridges. Returned in [0,1], 1 = the outermost ridge. */
export function barkHeight(u: number, v: number, o: OakBarkBake): number {
  const [fx, fy, , wf] = o.furrow;
  const w = furrowWarp(u, v, o);
  const f = ridgedFbm(u + w, v, fx, fy, o.furrowOctaves, o.seed);
  const p = plates(u, v, o);
  const [gx, gy, goct] = o.fine;
  const g = ridgedFbm(u + w * 0.4, v, gx, gy, goct, o.seed + 53);
  return clamp01(wf * f + o.plates[3] * p + o.fine[3] * g);
}

/** Albedo/roughness/AO/normal for the whole texture. The height field is built first
 * so the normal can take central differences of the SAME bytes the colour uses. */
export function bakeBarkMaps(o: OakBarkBake): BarkMaps {
  const n = o.size, n2 = n * n;
  const h = new Float32Array(n2);
  const li = new Float32Array(n2);
  for (let y = 0; y < n; y++) {
    const v = (y + 0.5) / n;
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n;
      h[y * n + x] = barkHeight(u, v, o);
      li[y * n + x] = lichenAt(u, v, o);
    }
  }
  const albedo = new Uint8Array(n2 * 4), normal = new Uint8Array(n2 * 4);
  const rough = new Uint8Array(n2 * 4), ao = new Uint8Array(n2 * 4);
  // Read the triples out of the row once: the pixel loop must not index per texel.
  const [dkR, dkG, dkB] = o.dark, [mdR, mdG, mdB] = o.mid;
  const [lcR, lcG, lcB] = o.lichenTint, lcAmt = o.lichen[3];
  for (let y = 0; y < n; y++) {
    const up = ((y + 1) % n) * n, dn = ((y - 1 + n) % n) * n, row = y * n;
    for (let x = 0; x < n; x++) {
      const i = row + x, i4 = i * 4;
      const dzx = ((h[row + ((x + 1) % n)] ?? 0) - (h[row + ((x - 1 + n) % n)] ?? 0)) * o.normalStrength;
      const dzy = ((h[up + x] ?? 0) - (h[dn + x] ?? 0)) * o.normalStrength;
      const inv = 1 / Math.sqrt(dzx * dzx + dzy * dzy + 1);
      normal[i4] = byte((-dzx * inv + 1) * 0.5);
      normal[i4 + 1] = byte((-dzy * inv + 1) * 0.5);
      normal[i4 + 2] = byte((inv + 1) * 0.5);
      normal[i4 + 3] = 255;
      const hh = h[i] ?? 0, lc = (li[i] ?? 0) * (0.35 + 0.65 * hh); // lichen rides the ridges
      const shade = o.darkMix + (1 - o.darkMix) * Math.pow(hh, o.darkGamma);
      const grain = (hash(x, y, o.seed + 7) - 0.5) * o.grain;
      const t = lc * lcAmt;
      albedo[i4] = byte(mix(mix(dkR, mdR, shade) + grain, lcR, t));
      albedo[i4 + 1] = byte(mix(mix(dkG, mdG, shade) + grain, lcG, t));
      albedo[i4 + 2] = byte(mix(mix(dkB, mdB, shade) + grain, lcB, t));
      albedo[i4 + 3] = 255;
      const r = mix(o.roughFurrow, o.roughRidge, hh) - o.roughLichen * lc;
      rough[i4] = rough[i4 + 1] = rough[i4 + 2] = byte(r);
      rough[i4 + 3] = 255;
      const a = o.aoBase + o.aoGain * Math.pow(hh, 0.8);
      ao[i4] = ao[i4 + 1] = ao[i4 + 2] = byte(a);
      ao[i4 + 3] = 255;
    }
  }
  return { albedo, normal, rough, ao };
}
