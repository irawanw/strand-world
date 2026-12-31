/* ShoreMap.ts - vendored: the shore/breaker bake (pure CPU, no three.js).
 * Source: Humpalumps/Ultra-Water (MIT) - src/water/shoreMap.js at the pin recorded in
 * THIRD_PARTY_NOTICES.md, ported by hand (plan instruction:
 * "port, do not re-invent"). Algorithm names kept: exact 2D Euclidean distance transform
 * (Felzenszwalb & Huttenlocher), a first-order fast-sweeping eikonal solver
 * (Godunov upwind, Gauss-Seidel in four sweep orders), Green's law shoaling and a
 * ray-tube convergence integral marched along the propagation rays.
 *
 * Purpose: the FFT cascades are open-ocean waves - flat waves of one wavelength
 * arriving from nowhere. A real beach instead has sets that SLOW DOWN, BUNCH UP,
 * BEND around headlands, GROW (shoal) and then BREAK in a line that follows the
 * coast. All four need three fields, and this file bakes them once per camera
 * position:
 *   shore  = (height m above the sea line, signed distance to the coast m,
 *             d sdf/dx, d sdf/dz)   sdf > 0 offshore, < 0 on land
 *   travel = (tau s, propagation dir x, dir z, shoal factor)
 *            tau = seconds a shallow-water front needs from the coastline,
 *            > 0 offshore and < 0 on land (so the phase stays smooth across the
 *            waterline, which is what lets one wave run up the sand).
 * `shaders/lib/shore.glsl` reads both and turns them into the Gerstner-ish shore
 * trains (`shoreWaves`) and the swash on the beach (`swash`).
 *
 * Inputs: `heightFn(x, z)` - height ABOVE THE SEA LINE in metres at a position
 * OFFSET FROM THE BAKE CENTRE (the reference assumes the island at 0,0; the caller
 * adds its own centre, and `uShoreCentre` does the same in the shader), the window
 * edge length in metres and the texel edge (512 -> 4 m texels at 2048 m).
 *
 * Outputs: `ShoreBake` - two `size*size*4` float32 arrays in the exact channel order
 * the shaders declare, plus the extent/size they must be sampled with. Rows are
 * major in z, texel centres at `(i + 0.5)/size - 0.5` times the extent, which is the
 * reference's own mapping (and matches a ClampToEdge LINEAR texture read at
 * `(xz - centre)/extent + 0.5`).
 *
 * Invariants: deterministic - no randomness anywhere, so the same (heightFn, extent,
 * size) gives the same bytes (AGENTS.md); `tau` is 0 on the waterline by
 * construction; `shoal` is clamped to [0.3, 2.5] so a bay can never fold the surface
 * into a vertical sheet; small land blobs (< 64 texels) are FLOODED before seeding,
 * otherwise every pebble gets a bullseye of crests around it.
 *
 * Cost: the EDT is O(size^2), the sweeps are O(size^2) x a few iterations, and the
 * ray-tube march runs on a half-res grid - ~0.3-1 s at 512, which is why this runs in
 * a worker (`workers/shoreJob.ts`) and never on the render thread.
 *
 * How to change safely: the reference's own note applies - first-order upwind rounds
 * fronts to ~1 texel (4 m at our extent) and the 1/sqrt(depth) singularity at the
 * waterline is under-resolved; if that ever shows, sweep to 2nd order or refine the
 * near-shore band rather than touching the channel layout. Channel order is a
 * contract with `shaders/lib/shore.glsl` and `world/depth/shoreMap.test.ts` pins the
 * ranges and signs. */

import { INF, boxBlur, edt2d } from './edt';

/** Gravity, m/s^2 - the shallow-water speed is sqrt(g * depth). */
const GRAV = 9.81;
/** Depth clamps (m) for the shallow-water speed: below DMIN the front would stop. */
const DMIN = 0.3;
const DMAX = 14;
/** Land blobs smaller than this (texels) do not seed fronts. */
const ISLET = 64;
/** Ray-tube window (m), march step (texels), offshore band (m). */
const RAY_L = 50;
const RAY_STEP = 3;
const RAY_BAND = 300;
/** Front curvature clamp, 1/m. */
const KAPPA_MAX = 1 / 25;

/** One bake: the two float4 fields, in the shader's channel order. */
export interface ShoreBake {
  /** `size*size*4`: (height above sea m, signed coast distance m, dsdf/dx, dsdf/dz). */
  shore: Float32Array;
  /** `size*size*4`: (travel time tau s, dir x, dir z, shoal factor). */
  travel: Float32Array;
  /** Window edge length, metres. */
  extent: number;
  /** Texel edge count. */
  size: number;
}

/** Height above the sea line, metres, at an offset from the bake centre. */
export type ShoreHeightFn = (x: number, z: number) => number;

// --- wave travel-time field (fast sweeping) ---------------------------------------

/** Sea mask with small islets flooded: seeding them would ring them with bullseye
 * crests; as (clamped-shallow, slow) water they refract the passing fronts instead. */
function wetMask(sea: Uint8Array, size: number): Uint8Array {
  const n = size * size;
  const wet = sea.slice();
  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  const comp = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (sea[s] || seen[s]!) continue;
    let top = 0;
    let cnt = 0;
    stack[top++] = s;
    seen[s] = 1;
    while (top > 0) {
      const k = stack[--top]!;
      const i = k % size;
      comp[cnt++] = k;
      if (i > 0 && !sea[k - 1] && !seen[k - 1]) {
        seen[k - 1] = 1;
        stack[top++] = k - 1;
      }
      if (i < size - 1 && !sea[k + 1] && !seen[k + 1]) {
        seen[k + 1] = 1;
        stack[top++] = k + 1;
      }
      if (k >= size && !sea[k - size] && !seen[k - size]) {
        seen[k - size] = 1;
        stack[top++] = k - size;
      }
      if (k < n - size && !sea[k + size] && !seen[k + size]) {
        seen[k + size] = 1;
        stack[top++] = k + size;
      }
    }
    if (cnt < ISLET) for (let q = 0; q < cnt; q++) wet[comp[q]!] = 1;
  }
  return wet;
}

/** Shallow-water front speed c = sqrt(g * clamp(depth)) and its texel crossing time. */
function speeds(height: Float32Array, c: Float32Array, slow: Float64Array, texel: number): void {
  for (let k = 0; k < c.length; k++) {
    const depth = Math.min(DMAX, Math.max(DMIN, -height[k]!));
    c[k] = Math.sqrt(GRAV * depth);
    slow[k] = texel / c[k]!;
  }
}

/** Seeds: texels with a 4-neighbour across the waterline get the distance to the
 * bilinear zero crossing from the per-axis crossings dx, dy (texels):
 * d = dx*dy / hypot(dx, dy). `T`/`open` are padded by a 1-texel border
 * ((size+2)^2, index k + 2j + size + 3) so the sweep stencil needs no edge tests;
 * open = 2 fixed/border, 1 recompute, 0 settled. */
function seed(
  T: Float64Array,
  open: Uint8Array,
  height: Float32Array,
  wet: Uint8Array,
  slow: Float64Array,
  size: number
): void {
  const W = size + 2;
  open.fill(2);
  for (let j = 0; j < size; j++) open.fill(1, (j + 1) * W + 1, (j + 1) * W + 1 + size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = j * size + i;
      const w = wet[k];
      const h = height[k]!;
      let dx = Infinity;
      let dy = Infinity;
      if (i > 0 && wet[k - 1] !== w) dx = h / (h - height[k - 1]!);
      if (i < size - 1 && wet[k + 1] !== w) dx = Math.min(dx, h / (h - height[k + 1]!));
      if (j > 0 && wet[k - size] !== w) dy = h / (h - height[k - size]!);
      if (j < size - 1 && wet[k + size] !== w) dy = Math.min(dy, h / (h - height[k + size]!));
      if (dx === Infinity && dy === Infinity) continue;
      const d =
        dx === Infinity
          ? dy
          : dy === Infinity
            ? dx
            : (dx * dy) / (Math.sqrt(dx * dx + dy * dy) || 1);
      const p = k + 2 * j + W + 1;
      T[p] = d * slow[k]!;
      open[p] = 2;
    }
  }
}

/** One Gauss-Seidel pass in sweep order (di, dj); only cells a neighbour changed
 * since their last visit are recomputed, and a change reopens the 4 neighbours. */
function pass(
  T: Float64Array,
  open: Uint8Array,
  slow: Float64Array,
  size: number,
  di: number,
  dj: number
): number {
  const W = size + 2;
  let changed = 0;
  for (let jj = 0, j = dj > 0 ? 0 : size - 1; jj < size; jj++, j += dj) {
    for (let ii = 0, i = di > 0 ? 0 : size - 1; ii < size; ii++, i += di) {
      const k = j * size + i;
      const p = k + 2 * j + W + 1;
      if (open[p] !== 1) continue;
      open[p] = 0;
      const l = T[p - 1]!;
      const r = T[p + 1]!;
      const u = T[p - W]!;
      const v = T[p + W]!;
      const a = l < r ? l : r;
      const b = u < v ? u : v;
      const f = slow[k]!;
      const d = a > b ? a - b : b - a;
      // Infinity - Infinity = NaN fails both tests below, so unreached cells stay put
      const t = d >= f ? (a < b ? a : b) + f : 0.5 * (a + b + Math.sqrt(2 * f * f - d * d));
      if (t < T[p]! - 1e-4) {
        T[p] = t;
        changed++;
        if (open[p - 1] === 0) open[p - 1] = 1;
        if (open[p + 1] === 0) open[p + 1] = 1;
        if (open[p - W] === 0) open[p - W] = 1;
        if (open[p + W] === 0) open[p + W] = 1;
      }
    }
  }
  return changed;
}

const sweep = (T: Float64Array, open: Uint8Array, slow: Float64Array, size: number): number =>
  pass(T, open, slow, size, 1, 1) +
  pass(T, open, slow, size, -1, 1) +
  pass(T, open, slow, size, 1, -1) +
  pass(T, open, slow, size, -1, -1);

/** The sweep is unsigned on both sides of the coast; negate on land so the front
 * phase stays smooth across the waterline. */
function signedTau(T: Float64Array, wet: Uint8Array, size: number): Float32Array {
  const tau = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = j * size + i;
      const t = T[k + 2 * j + size + 3]!;
      tau[k] = t === Infinity ? 0 : wet[k] ? t : -t;
    }
  }
  return tau;
}

/** dir = -grad tau / |grad tau|; the coherence is |grad tau| * c (about 1 on clean
 * fronts) and collapses on shocks, where fronts from two coast stretches meet. */
function frontDir(
  tau: Float32Array,
  c: Float32Array,
  dirX: Float32Array,
  dirZ: Float32Array,
  coh: Float32Array,
  size: number,
  texel: number
): void {
  for (let j = 0; j < size; j++) {
    const jm = j > 0 ? -size : 0;
    const jp = j < size - 1 ? size : 0;
    for (let i = 0; i < size; i++) {
      const k = j * size + i;
      const im = i > 0 ? -1 : 0;
      const ip = i < size - 1 ? 1 : 0;
      const gx = tau[k + ip]! - tau[k + im]!;
      const gz = tau[k + jp]! - tau[k + jm]!;
      const g = Math.sqrt(gx * gx + gz * gz);
      if (g > 1e-9) {
        dirX[k] = -gx / g;
        dirZ[k] = -gz / g;
      }
      const q = Math.min(1, Math.max(0, ((g / (2 * texel)) * c[k]! - 0.7) / 0.25));
      coh[k] = q * q * (3 - 2 * q);
    }
  }
}

/** Front curvature kappa = div(grad tau / |grad tau|) = -div(dir), 1/m (> 0 off
 * headlands), clamped and zeroed on shocks so the ray-tube term stays smooth. */
function curvature(
  dirX: Float32Array,
  dirZ: Float32Array,
  coh: Float32Array,
  size: number,
  texel: number
): Float32Array {
  const kappa = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    const jm = j > 0 ? -size : 0;
    const jp = j < size - 1 ? size : 0;
    for (let i = 0; i < size; i++) {
      const k = j * size + i;
      const im = i > 0 ? -1 : 0;
      const ip = i < size - 1 ? 1 : 0;
      const kp = -(dirX[k + ip]! - dirX[k + im]! + (dirZ[k + jp]! - dirZ[k + jm]!)) / (2 * texel);
      kappa[k] = Math.min(KAPPA_MAX, Math.max(-KAPPA_MAX, kp)) * coh[k]!;
    }
  }
  return kappa;
}

/** Ray-tube: G = int kappa e^(-s/L) ds marched OFFSHORE along the ray (-dir); the
 * amplitude goes like tube width^-1/2 = exp(G/2), so a straight coast is 1, a
 * headland focuses (> 1) and a bay defocuses (< 1). Faded beyond RAY_BAND offshore,
 * and marched from just inland too so the upsampling does not fade it at the
 * waterline. G is smooth, so it is marched on every other texel. */
function rayTube(
  kappa: Float32Array,
  dirX: Float32Array,
  dirZ: Float32Array,
  sdf: Float32Array,
  size: number,
  texel: number
): Float32Array {
  const h = size >> 1;
  const G = new Float32Array(h * h);
  const ds = RAY_STEP * texel;
  const steps = Math.ceil((2.5 * RAY_L) / ds);
  const wts = new Float32Array(steps);
  for (let s = 0; s < steps; s++) wts[s] = Math.exp((-s * ds) / RAY_L) * ds;
  for (let J = 0; J < h; J++) {
    for (let I = 0; I < h; I++) {
      const i = 2 * I;
      const j = 2 * J;
      const k = j * size + i;
      const band = Math.min(1, Math.max(0, (RAY_BAND - sdf[k]!) / 80));
      if (sdf[k]! < -3 * texel || band === 0) continue;
      let x = i;
      let y = j;
      let g = 0;
      for (let s = 0; s < steps; s++) {
        const ii = Math.min(size - 2, Math.floor(x));
        const jj = Math.min(size - 2, Math.floor(y));
        const m = jj * size + ii;
        const fx = x - ii;
        const fy = y - jj;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;
        g +=
          wts[s]! *
          (kappa[m]! * w00 + kappa[m + 1]! * w10 + kappa[m + size]! * w01 + kappa[m + size + 1]! * w11);
        x -= RAY_STEP * (dirX[m]! * w00 + dirX[m + 1]! * w10 + dirX[m + size]! * w01 + dirX[m + size + 1]! * w11);
        y -= RAY_STEP * (dirZ[m]! * w00 + dirZ[m + 1]! * w10 + dirZ[m + size]! * w01 + dirZ[m + size + 1]! * w11);
        if (x < 0 || y < 0 || x > size - 1 || y > size - 1) break;
      }
      G[J * h + I] = g * band;
    }
  }
  return G;
}

/** (tau, dir.x, dir.z, shoal): shoal = Green's law (depth/DMAX)^-1/4 times the
 * ray-tube factor exp(G/2), times the blurred front coherence - on shocks the dirs
 * converge and Gerstner crests would fold into vertical sheets, so the waves fade. */
function pack(
  tau: Float32Array,
  dirX: Float32Array,
  dirZ: Float32Array,
  G: Float32Array,
  height: Float32Array,
  fade: Float32Array,
  size: number
): Float32Array {
  const h = size >> 1;
  const data = new Float32Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    const y = Math.min(h - 1, j * 0.5);
    const J = Math.min(h - 2, Math.floor(y));
    const fy = y - J;
    for (let i = 0; i < size; i++) {
      const x = Math.min(h - 1, i * 0.5);
      const I = Math.min(h - 2, Math.floor(x));
      const fx = x - I;
      const m = J * h + I;
      const g =
        (G[m]! * (1 - fx) + G[m + 1]! * fx) * (1 - fy) + (G[m + h]! * (1 - fx) + G[m + h + 1]! * fx) * fy;
      const k = j * size + i;
      const green =
        1 / Math.sqrt(Math.sqrt(Math.min(1, Math.max(0.04, Math.max(-height[k]!, 0.6) / DMAX))));
      data[k * 4] = tau[k]!;
      data[k * 4 + 1] = dirX[k]!;
      data[k * 4 + 2] = dirZ[k]!;
      data[k * 4 + 3] =
        Math.min(2.5, Math.max(0.3, g === 0 ? green : green * Math.exp(0.5 * g))) * fade[k]!;
    }
  }
  return data;
}

/** tau/dir/shoal from the height and the signed coast distance. */
function bakeTravel(
  height: Float32Array,
  sea: Uint8Array,
  sdf: Float32Array,
  size: number,
  texel: number
): Float32Array {
  const wet = wetMask(sea, size);
  const c = new Float32Array(size * size);
  const slow = new Float64Array(size * size);
  speeds(height, c, slow, texel);
  const W = (size + 2) * (size + 2);
  const T = new Float64Array(W).fill(INF);
  const open = new Uint8Array(W);
  seed(T, open, height, wet, slow, size);
  for (let it = 0; it < 12 && sweep(T, open, slow, size) > 0; it++);
  const tau = boxBlur(boxBlur(signedTau(T, wet, size), size, 2), size, 2);
  const dirX = new Float32Array(size * size);
  const dirZ = new Float32Array(size * size);
  const coh = new Float32Array(size * size);
  frontDir(tau, c, dirX, dirZ, coh, size, texel);
  const kappa = boxBlur(boxBlur(curvature(dirX, dirZ, coh, size, texel), size, 2), size, 2);
  const fade = boxBlur(boxBlur(coh, size, 2), size, 2);
  return pack(tau, dirX, dirZ, rayTube(kappa, dirX, dirZ, sdf, size, texel), height, fade, size);
}

/** The whole shore bake. `extent` is the window edge in metres, `size` the texel
 * edge; `heightFn` is height above the sea line at an offset from the centre. */
export function bakeShoreMap(heightFn: ShoreHeightFn, extent: number, size = 512): ShoreBake {
  const texel = extent / size;
  const n = size * size;
  const height = new Float32Array(n);
  const land = new Uint8Array(n);
  const sea = new Uint8Array(n);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const h = heightFn(((i + 0.5) / size - 0.5) * extent, ((j + 0.5) / size - 0.5) * extent);
      const k = j * size + i;
      height[k] = h;
      land[k] = h > 0 ? 1 : 0;
      sea[k] = h <= 0 ? 1 : 0;
    }
  }
  const toLand = edt2d(land, size);
  const toSea = edt2d(sea, size);
  // the half-texel offset puts the zero crossing BETWEEN land and sea texels
  let sdf: Float32Array = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    sdf[k] = sea[k]
      ? (Math.sqrt(toLand[k]!) - 0.5) * texel
      : -(Math.sqrt(toSea[k]!) - 0.5) * texel;
  }
  sdf = boxBlur(boxBlur(sdf, size, 2), size, 2);

  const shore = new Float32Array(n * 4);
  const s = (x: number, y: number): number =>
    sdf[Math.min(size - 1, Math.max(0, y))! * size + Math.min(size - 1, Math.max(0, x))!]!;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = j * size + i;
      shore[k * 4] = height[k]!;
      shore[k * 4 + 1] = sdf[k]!;
      shore[k * 4 + 2] = (s(i + 1, j) - s(i - 1, j)) / (2 * texel);
      shore[k * 4 + 3] = (s(i, j + 1) - s(i, j - 1)) / (2 * texel);
    }
  }
  return { shore, travel: bakeTravel(height, sea, sdf, size, texel), extent, size };
}
