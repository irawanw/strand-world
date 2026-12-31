/* depthField.ts - the water-depth window the sea surface needs.
 * Purpose: the FFT cascades are open-ocean waves. A wave train that keeps its full
 * height into the beach is the "swimming shoreline" bug keeps shooting:
 * the sea must LOSE energy as the water gets shallower (swell shoals then breaks,
 * chop survives almost to the dry line). Both the vendored vertex displacement
 * (`shaders/lib/sea.glsl` -> `cascadeDamp`) and any CPU consumer need one number per
 * surface point: the WATER DEPTH `seaLevelM - heightAt(x, z)`, metres, negative on
 * land. This file bakes that field into a square window that follows the camera.
 * Inputs: a `HeightField` (the same `createHeightField` object the chunks are baked
 * from, so the sea and the ground can never disagree - R1), the sea line, a centre,
 * an edge length and a texel count.
 * Outputs: `DepthWindow` - one float per texel (`r` = depth in metres, row-major,
 * texel centres on `centre - extent/2 + i * step`, `step = extent/(n-1)`), plus
 * `depthAt` (the bilinear CPU twin of the shader's LINEAR-filtered sample) and
 * `cascadeDamp` (the CPU twin of the GLSL weight), plus `anyWaterNear` (the answer
 * to "can the sea be on screen from here at all", which gates the sea's draw and its
 * two offscreen scene passes).
 * Invariants: the window is a FUNCTION OF THE CENTRE ONLY - no hysteresis, no
 * smoothing over time, so the same camera position always gets the same bytes
 * (AGENTS.md determinism; the test re-bakes and compares). `sampleGrid` fixes the
 * coordinate arithmetic, so two windows whose centres differ by a whole number of
 * texels agree bit-for-bit on the overlap. Depth is never clamped at bake time: a
 * negative value means "this texel is land", and the shader's `cascadeDamp` turns
 * that into zero displacement, which is what keeps the water off the sand.
 * How to change safely: `n`/`extentM` live in `config/water.ts` (`depth`). Raising
 * `extentM` past ~4 km costs one float per texel and one synchronous 65 k-sample
 * bake in the WORKER - never move the bake to the main thread. If the window shrinks,
 * lower `rebakeM` with it, or a fast camera outruns the stale window and the damp
 * pops; outside the window the shader assumes DEEP water, which is the safe error
 * (a flat near-shore band would be visible, a slightly over-energetic wave 2 km out
 * is not). */
import type { HeightField } from '../height/height';

/** Depth (m) the shader assumes for a surface point outside the baked window. Deep
 * enough to leave every cascade at full strength: the far sea is open ocean. */
export const DEEP_M = 40;

/** One baked depth window: `data[texel]` = metres of water over the bed. */
export interface DepthWindow {
  /** Texel edge count (square grid). */
  n: number;
  /** World metres at the window centre. */
  centreX: number;
  centreZ: number;
  /** Edge length of the square window, metres. */
  extentM: number;
  /** `n*n` floats, row-major (i = +X, j = +Z), metres of water (negative = land). */
  data: Float32Array;
}

/** Texel step of a window, metres: the lattice pitch `sampleGrid` is given. */
export function depthStep(extentM: number, n: number): number {
  return extentM / (n - 1);
}

/** Bake the window centred on (centreX, centreZ). `scratchH` is an optional
 * `n*n` scratch for the raw heights; the returned `data` is always fresh, because
 * the caller uploads it into a texture and may keep it alive across bakes. */
export function bakeDepthWindow(
  field: HeightField,
  seaLevelM: number,
  centreX: number,
  centreZ: number,
  extentM: number,
  n: number,
  scratchH?: Float32Array
): DepthWindow {
  const step = depthStep(extentM, n);
  const heights = scratchH && scratchH.length === n * n ? scratchH : new Float32Array(n * n);
  // Texel CENTRES on the lattice, so the window is symmetric about the camera and
  // the shader's uv = (xz - centre)/extent + 0.5 lands on texel centres exactly.
  field.sampleGrid(centreX - extentM / 2, centreZ - extentM / 2, step, n, heights);
  const data = new Float32Array(n * n);
  for (let k = 0; k < n * n; k++) data[k] = seaLevelM - heights[k]!;
  return { n, centreX, centreZ, extentM, data };
}

/** Is this world point covered by the window? The CPU twin of the shader's uv test
 * (outside, the shader assumes `DEEP_M`). */
export function inWindow(w: DepthWindow, x: number, z: number): boolean {
  const h = w.extentM / 2;
  return Math.abs(x - w.centreX) <= h && Math.abs(z - w.centreZ) <= h;
}

/** Bilinear depth at a world point - the CPU twin of a LINEAR-filtered sample of the
 * window, CLAMP_TO_EDGE at the border (the shader applies its own outside rule on
 * top, so this function deliberately reports the texel value, not `DEEP_M`). */
export function depthAt(w: DepthWindow, x: number, z: number): number {
  const step = depthStep(w.extentM, w.n);
  const fx = (x - (w.centreX - w.extentM / 2)) / step;
  const fz = (z - (w.centreZ - w.extentM / 2)) / step;
  const i0 = Math.floor(fx);
  const j0 = Math.floor(fz);
  const tx = fx - i0;
  const tz = fz - j0;
  const i1 = i0 + 1;
  const j1 = j0 + 1;
  const ci0 = clampIndex(i0, w.n);
  const ci1 = clampIndex(i1, w.n);
  const cj0 = clampIndex(j0, w.n);
  const cj1 = clampIndex(j1, w.n);
  const d00 = w.data[cj0 * w.n + ci0]!;
  const d10 = w.data[cj0 * w.n + ci1]!;
  const d01 = w.data[cj1 * w.n + ci0]!;
  const d11 = w.data[cj1 * w.n + ci1]!;
  return (d00 * (1 - tx) + d10 * tx) * (1 - tz) + (d01 * (1 - tx) + d11 * tx) * tz;
}

function clampIndex(i: number, n: number): number {
  return i < 0 ? 0 : i > n - 1 ? n - 1 : i;
}

/** The cascade weights by water depth - the CPU twin of `cascadeDamp` in
 * `shaders/lib/sea.glsl` (ultra-water, MIT), which is the same two smoothsteps.
 * `swellFullDepthM` is where the long swell exists at full strength; below ~2 m the
 * swell has been replaced by shore waves (draws those). Chop survives down to
 * -0.4 m, i.e. just onto the dry line, and is zero on land. A WET pixel (depth >= 0)
 * keeps at least a quarter chop (: the reference's exact zero made
 * any mis-baked pocket render as a dead mirror - the hill_ocean "lens"); the GLSL
 * twin in shaders/lib/sea.glsl carries the same floor via `step(0.0, depth)`.
 * Returns [swell, midChop, nearChop] in 0..1. */
export function cascadeDamp(
  depth: number,
  swellFullDepthM: number,
  chopShallow: number
): [number, number, number] {
  const swell = smoothstepRange(2, swellFullDepthM, depth);
  let chop =
    smoothstepRange(-0.4, 2, depth) * (chopShallow + (1 - chopShallow) * smoothstepRange(0, 10, depth));
  if (depth >= 0) chop = Math.max(chop, 0.25);
  return [swell, chop, chop];
}

function smoothstepRange(edge0: number, edge1: number, x: number): number {
  const t = (x - edge0) / (edge1 - edge0);
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/** Should the window be re-baked for this camera position? Pure so the policy is
 * testable and the worker stays free of state. */
export function needsRebake(
  centreX: number,
  centreZ: number,
  camX: number,
  camZ: number,
  rebakeM: number
): boolean {
  const dx = camX - centreX;
  const dz = camZ - centreZ;
  return dx * dx + dz * dz > rebakeM * rebakeM;
}

/** Can the sea be on screen from (x, z) at all?
 *
 * The sea mesh is an infinite plane at `seaLevelM`, so it is only ever VISIBLE where
 * the ground is below that line - i.e. where this field is positive. Everything else
 * it draws is buried under the terrain and thrown away by the depth test, which is why
 * the sea's own draw and its two FULL-scene offscreen passes are gated on this answer.
 *
 * True when a texel CENTRE within `rangeM` of (x, z) holds water. The lattice is the
 * one `uWorldDepthTex`'s uv convention implies for a map centred on the origin - texel
 * `i` at `(i / (n - 1) - 0.5) * extentM` - within half a texel of what the shader's
 * LINEAR sample reads, which is far below the metre this question needs. The radius
 * carries one cell of slack: the caller asks about the neighbourhood the camera is in,
 * not about a point, and the answer must not flip when the camera moves a few metres.
 *
 * `edgeKeepM` is the world BORDER rule, and it answers TRUE on its own: past the edge of
 * the baked square there is no terrain either, and the sea plane IS the horizon out there
 * (the shader assumes `DEEP_M` = open ocean). A camera within `edgeKeepM` of the square -
 * or outside it - therefore always keeps the sea. The number is the fog range, because
 * past it the border and the water beyond it are the sky colour anyway; the world-edge
 * pose (`terrain_edge`, 1 900 m inside the border) is what this rule exists for.
 *
 * Independently of `edgeKeepM`, a scan window that runs past the square answers TRUE:
 * the map cannot answer there, and for a visibility gate the safe error is to draw the
 * sea, not to erase it.
 *
 * `depthAt(texel)` is row-major (i = +X fastest) and returns metres of water; the
 * caller decodes whatever it stores (halfs in the GPU copy, floats in a CPU window), so
 * this stays pure and testable without three.js or a worker. */
export function anyWaterNear(opts: {
  x: number;
  z: number;
  rangeM: number;
  extentM: number;
  n: number;
  depthAt: (texel: number) => number;
  edgeKeepM?: number;
}): boolean {
  const { x, z, rangeM, extentM, n, depthAt, edgeKeepM = 0 } = opts;
  // The border rule needs no map: outside the square `inside` is negative, so this also
  // covers a camera that is already standing in the ocean.
  const half = extentM / 2;
  if (Math.min(half - Math.abs(x), half - Math.abs(z)) <= edgeKeepM) return true;
  // A 1-texel map is the placeholder the renderer holds before the first bake lands.
  if (n < 2) return true;
  const step = extentM / (n - 1);
  const reach = rangeM + step;
  const k = Math.ceil(reach / step);
  const i0 = Math.round((x + half) / step);
  const j0 = Math.round((z + half) / step);
  if (i0 - k < 0 || j0 - k < 0 || i0 + k > n - 1 || j0 + k > n - 1) return true;
  const r2 = reach * reach;
  for (let j = j0 - k; j <= j0 + k; j++) {
    const dz = j * step - half - z;
    for (let i = i0 - k; i <= i0 + k; i++) {
      const dx = i * step - half - x;
      if (dx * dx + dz * dz > r2) continue;
      if (depthAt(j * n + i) > 0) return true;
    }
  }
  return false;
}
