/* terrainJob.ts - the pure chunk computation the terrain worker runs.
 * Purpose: keep ALL worker logic in a Node-testable function; the worker
 * file is only message plumbing. Inputs: ChunkRequest (seed + rect, NO camera).
 * Outputs: ChunkResult with two RGBA32F height lattices (the three R2 cut
 * channels at the own and the parent vertex step, metres), three RGBA16F normal
 * grids (one per cut, own + parent interpolant), and minY/maxY - the exact
 * vertical extent of that lattice, which the renderer needs to build a correct
 * frustum-cull box (P2.0a: a node on an 800 m mountain culled at sea level
 * makes the ground vanish).
 * NO CAMERA INPUT (T0b, the flash fix): the bake used to take the quantised
 * camera and fade the field per point, so every 64 m cell the camera crossed
 * invalidated every resident tile and the terrain visibly re-baked itself while
 * the player walked. The three cut channels (world/height/cuts.ts) are functions
 * of world position alone, so a tile is baked once, never dropped for a camera
 * move, and the camera only moves the BLEND - which the shaders compute per frame
 * from the live distance (shaders/lib/cuts.glsl).
 * Height layout, 4 x float32 per texel (RGBA32F, uploaded straight to the GPU),
 * one lattice for this node's own vertex step and one for the parent ring:
 *   r,g,b = h_full, h_mid, h_low (cuts.ts order); a = the splat curvature in
 *   [-1,1] (POSITIVE = convex), baked from `curvatureAt` at SPLAT_V1.sampleStepM,
 *   which the ground shader reads instead of differencing the height itself.
 *   the parent lattice holds what the coarser ring (vertex step 2 x) draws at the
 *   SAME point, bilinearly spread over this lattice.
 * The vertex shader blends the three cuts by camera distance and then mixes
 * own/parent by the geomorph factor (PT1a): a morphed vertex must land on the
 * surface its coarser neighbour will actually draw, and since the two rings no
 * longer draw one identical lattice the parent channel is load-bearing again. At
 * every EVEN texel it equals the parent node's own channel bit-for-bit - same
 * field, same world point - which is the CDLOD seam.
 * Normal layout, 4 x half-float per texel (RGBA16F, values already in [-1,1],
 * ny rebuilt as sqrt(1-nx²-nz²) > 0 - lossless because terrain normals point up),
 * ONE GRID PER CUT (full, mid, low):
 *   xy = the CENTRAL difference of that cut's field, at this chunk's own step
 *        (the surface the node draws at morph 0);
 *   zw = the same cut differenced on the parent lattice at the parent step
 *        (2 x step) and bilinearly interpolated to this texel.
 * Both channels are central differences, and both take their rim from a real ring
 * of samples one step outside the rect instead of a clamped repeat of the edge
 * texel. The clamp was the LOD ring crease: each side of a shared edge then
 * differenced one-sided at half its baseline, in opposite directions, which
 * measured 12.8 deg median / 70 deg p95 of normal disagreement along shared edges
 * on seed 7 (the visible line in walk_path_1/_3).
 * The zw channel is what lets the fragment shader blend a node's rim onto the
 * coarser neighbour beside it (render/terrain/edgeBlend.ts). It matches that
 * neighbour exactly: a chunk's west/north corner is a multiple of its size =
 * 64 × step, so every EVEN texel sits on the world-aligned 2×step lattice and
 * both chunks store bit-identical values there; interpolating them reproduces the
 * neighbour's own bilinear filtering between texels, which is the second half of
 * the crease (a per-texel coarse difference alone left a dashed line at the odd
 * points, measured p95 14.7 deg). render/terrain/seamCheck.ts measures the
 * residual and the shot harness gates it below 2 deg.
 * Half floats, not the old RG8: an 8-bit nx step is 1/255, i.e. a 0.2 deg normal
 * step on a 3 deg slope, which shows up as bands on gentle hills. RGBA16F is the
 * only core, linear-filterable 16-bit RGBA in WebGL2 (RGBA16 UNorm needs the
 * EXT_texture_norm16 extension, which many drivers lack).
 * Invariants (T0b, TERRAIN_GUIDE R1/R2): every cut is a pure function of
 * (seed, x, z), so ring L and ring L+1 agree bit-for-bit at every lattice point
 * they share - in all three channels - and channel r is bit-identical to
 * `HeightV1.sampleGrid(..., CUT_FULL)`, which pins the ground the player walks on
 * to the surface that is drawn.
 * n is odd, so (n-1)/2 + 1 coarse texels span the grid; minY/maxY are the exact
 * min/max over BOTH height lattices (the drawn surface can be either of them,
 * depending on the geomorph factor); shouldAbort is checked every 8 rows of the
 * normal pass and computeChunk then returns null.
 * How to change safely: rect arithmetic must match the quadtree's chunk rects
 * (P1.4); the normal layout is read by terrain.frag.glsl, seamCheck.ts and the
 * harness gate, the height layout by terrain.vert.glsl, heightProbe.ts,
 * aliasing.ts and the DataTexture formats in terrainSystem.ts - all together. */
import type { HeightField } from '../world/height/height';
import { CUT_FULL, CUT_LOW, CUT_MID, type HeightCut } from '../world/height/cuts';
import { SPLAT_V1 } from '../config/splat';
import { curvatureAt } from '../world/materials/splat';
import { floatToHalf, halfToFloat } from '../core/half';

export interface ChunkRect {
  /** West edge, metres. */
  x0: number;
  /** North edge, metres. */
  z0: number;
  /** Vertex spacing, metres. */
  step: number;
  /** Vertices per side (grid is n×n, odd). */
  n: number;
}

export interface ChunkRequest {
  /** World seed; the height field is a pure function of (seed, x, z). */
  seed: number;
  /** Chunk key `l.x.y` — pool cancellation + cache identity. */
  key: string;
  level: number;
  rect: ChunkRect;
}
export interface ChunkResult {
  key: string;
  /** RGBA32F lattice, row-major n×n, four floats per texel: [h_full, h_mid,
   * h_low, curvature] at this node's own vertex step (see the header). */
  height: Float32Array;
  /** RGBA32F, same layout: the same three cuts on the PARENT lattice (vertex
   * step 2 x), bilinearly spread - what the vertex shader morphs toward. Channel
   * a is the SAME curvature as `height` (same world point, same function). */
  heightParent: Float32Array;
  /** row-major n×n RGBA16F per cut: xy = own-step normal, zw = parent-step
   * interpolant. Index by cut: [full, mid, low]. */
  normals: Uint16Array[];
  /** lowest / highest grid vertex in this chunk, metres above sea level */
  minY: number;
  maxY: number;
  /** the ground window it was baked from (DemMap.at) */
  at?: { readonly cx: number; readonly cz: number } | undefined;
}

/** Half-float bits of a normal component in [-1,1]. RGBA16F is core and
 * linear-filterable in WebGL2; RGBA16 UNorm is NOT (it needs EXT_texture_norm16,
 * missing on many GPUs/browsers, where the upload would read as garbage/black).
 * ~11 bits of mantissa is far finer than the 2 deg seam gate. */
export function encodeNormal(v: number): number {
  return floatToHalf(Math.min(1, Math.max(-1, v)));
}

/** Half-float decode; shared by the tests and render/terrain/seamCheck.ts. */
export function decodeNormal(raw: number): number {
  return halfToFloat(raw);
}

/** The three cut channels of one chunk: the field sampled on this ring's own
 * lattice and on the parent's, plus the central-difference normals of each cut on
 * each lattice (TERRAIN_GUIDE R1/R2, task T0b). Nothing here reads the camera:
 * a cut is a wavelength test on the octave list (cuts.ts `cutMask`), so the same
 * world point answers the same three numbers to every ring, at every frame, which
 * is the seam property render/terrain/seamCheck.test.ts pins and the reason no
 * tile is ever re-baked.
 *
 * A lattice with vertex step d cannot show wavelengths below 2d; drawing them
 * anyway is what turned the seed-7 ridges into 2-3 m staircase teeth at level 3
 * (P2.0b2b: 4.95 deg tooth angle at 4 m spacing). The fix used to be a fade keyed
 * on the ring's step (a line on every tile border) and then on the quantised
 * camera (a flash on every cell change). It is now the fixed cut set, and the
 * shader cross-fades the channels across the distance bands where each lattice
 * stops being able to hold the octaves it drops.
 *
 * The mechanism here before PT1b convolved the summed lattice with a binomial
 * (PT1a). It cost (n + 4p)^2 field evaluations per chunk and a convolution is not
 * a field parameter, so the CPU twin in heightProbe.ts could not evaluate the
 * surface the GPU was actually drawing. */

/** Sample of one cut channel at lattice indices; both passes read the two
 * lattices through these closures (own step and parent step). */
type Sample = (i: number, j: number, c: number) => number;

/** The three cut channels, in upload order (terrain.vert.glsl reads r,g,b). */
const CUTS: readonly HeightCut[] = [CUT_FULL, CUT_MID, CUT_LOW];
const NC = CUTS.length;

/** Coarse cell + bilinear weight per texel coordinate. Both passes morph with
 * the SAME table, so the height channel and the zw normals agree on the cell
 * boundary (the last coarse cell is clamped once, here). */
interface CoarseMap {
  cell: Int32Array;
  frac: Float32Array;
}

function coarseMap(n: number, m: number): CoarseMap {
  const cell = new Int32Array(n);
  const frac = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const f = k / 2;
    const c = Math.min(Math.floor(f), m - 2);
    cell[k] = c;
    frac[k] = f - c;
  }
  return { cell, frac };
}

/** Bilinear weights (tx, tz) over the four surrounding coarse samples. The
 * height morph and the parent-normal zw channel share this so both agree at
 * every even texel, where the weights are 0/1. */
function bilerp(p00: number, p10: number, p01: number, p11: number, tx: number, tz: number): number {
  return (p00 + tx * (p10 - p00)) * (1 - tz) + (p01 + tx * (p11 - p01)) * tz;
}

/** Visit every texel of the n x n lattice with its coarse cell/fraction and flat
 * RGBA offset. The height and normal passes walk the same lattice, so the walk
 * (including the abort cadence) lives here once; each caller supplies its body.
 * Returns false when the abort hook stopped the walk (the caller returns null). */
function walkTexels(
  n: number,
  cm: CoarseMap,
  shouldAbort: (() => boolean) | undefined,
  visit: (
    i: number,
    j: number,
    ci: number,
    cj: number,
    tx: number,
    tz: number,
    k: number
  ) => void
): boolean {
  for (let j = 0; j < n; j++) {
    if (j % 8 === 0 && shouldAbort?.()) return false;
    const cj = cm.cell[j]!;
    const tz = cm.frac[j]!;
    for (let i = 0; i < n; i++) {
      visit(i, j, cm.cell[i]!, cj, cm.frac[i]!, tz, (j * n + i) * 4);
    }
  }
  return true;
}

/** RGBA32F own + parent height channels and the exact vertical extent. The
 * parent lattice is bilinearly spread over the own one so a morphed vertex reads
 * the neighbour's surface at its own texel; at even texels the weights are 0/1
 * and the value is the parent's own texel exactly. Null if aborted mid-way. */
function buildHeight(
  x0: number,
  z0: number,
  step: number,
  n: number,
  cm: CoarseMap,
  height: HeightField,
  at: Sample,
  atP: Sample,
  shouldAbort?: () => boolean
): { h: Float32Array; hp: Float32Array; minY: number; maxY: number } | null {
  const h = new Float32Array(n * n * 4);
  const hp = new Float32Array(n * n * 4);
  let minY = Infinity;
  let maxY = -Infinity;
  const ok = walkTexels(n, cm, shouldAbort, (i, j, ci, cj, tx, tz, k) => {
    for (let c = 0; c < NC; c++) {
      const v = at(i, j, c);
      const pv = bilerp(atP(ci, cj, c), atP(ci + 1, cj, c), atP(ci, cj + 1, c), atP(ci + 1, cj + 1, c), tx, tz);
      h[k + c] = v;
      hp[k + c] = pv;
      // Both channels count: at morph = 1 the node draws the parent surface.
      if (v < minY) minY = v;
      if (v > maxY) maxY = v;
      if (pv < minY) minY = pv;
      if (pv > maxY) maxY = pv;
    }
    // Channel a: the splat curvature, baked from the WORLD field at the fixed
    // CPU baseline - the same `curvatureAt` call world/materials/splat.ts makes
    // for its own bake - so it is a pure function of (seed, x, z). Two chunks
    // sharing a border texel, and a ring and its parent, all store the same
    // number there. The fragment shader used to difference uHeight itself with
    // +-off taps around the fragment, and near a tile border those taps leave the
    // tile's 0..1 uv and clamp to the edge texel: the Laplacian was wrong along
    // EVERY tile border and the curvature-driven splat painted a tan line on each
    // one.
    const curv = curvatureAt(
      height,
      x0 + i * step,
      z0 + j * step,
      SPLAT_V1.sampleStepM,
      SPLAT_V1.curvatureSatM
    );
    h[k + 3] = curv;
    // the parent tile's a is free: the land paint, so far ground past the field map's reach has it too
    hp[k + 3] = height.paintAt?.(x0 + i * step, z0 + j * step) ?? 0;
  });
  return ok ? { h, hp, minY, maxY } : null;
}

/** RGBA16F normal grids, one per cut: xy = own-step central difference, zw = the
 * PARENT node's own normals (same central difference at 2*step on the
 * world-aligned lattice every neighbour agrees on) bilinearly interpolated.
 * Null if aborted mid-way. */
function buildNormals(
  step: number,
  n: number,
  m: number,
  cm: CoarseMap,
  at: Sample,
  atP: Sample,
  shouldAbort?: () => boolean
): Uint16Array[] | null {
  const coarse: Float32Array[] = [];
  for (let c = 0; c < NC; c++) {
    const co = new Float32Array(m * m * 2);
    for (let cj = 0; cj < m; cj++) {
      for (let ci = 0; ci < m; ci++) {
        const dhdx = (atP(ci + 1, cj, c) - atP(ci - 1, cj, c)) / (4 * step);
        const dhdz = (atP(ci, cj + 1, c) - atP(ci, cj - 1, c)) / (4 * step);
        const inv = 1 / Math.sqrt(dhdx * dhdx + 1 + dhdz * dhdz);
        const ck = (cj * m + ci) * 2;
        co[ck] = -dhdx * inv;
        co[ck + 1] = -dhdz * inv;
      }
    }
    coarse.push(co);
  }

  const normals: Uint16Array[] = CUTS.map(() => new Uint16Array(n * n * 4));
  const ok = walkTexels(n, cm, shouldAbort, (i, j, ci, cj, tx, tz, k) => {
    for (let c = 0; c < NC; c++) {
      const cut = CUTS[c]!;
      const dhdx = (at(i + 1, j, cut) - at(i - 1, j, cut)) / (2 * step);
      const dhdz = (at(i, j + 1, cut) - at(i, j - 1, cut)) / (2 * step);
      const inv = 1 / Math.sqrt(dhdx * dhdx + 1 + dhdz * dhdz);
      const co = coarse[c]!;
      const a = (cj * m + ci) * 2;
      const b = a + 2;
      const d = ((cj + 1) * m + ci) * 2;
      const e = d + 2;
      const out = normals[c]!;
      out[k] = encodeNormal(-dhdx * inv);
      out[k + 1] = encodeNormal(-dhdz * inv);
      out[k + 2] = encodeNormal(bilerp(co[a]!, co[b]!, co[d]!, co[e]!, tx, tz));
      out[k + 3] = encodeNormal(bilerp(co[a + 1]!, co[b + 1]!, co[d + 1]!, co[e + 1]!, tx, tz));
    }
  });
  return ok ? normals : null;
}

/** Cut channels + normals for one chunk. Null if aborted mid-way. */
export function computeChunk(
  req: ChunkRequest,
  height: HeightField,
  shouldAbort?: () => boolean
): ChunkResult | null {
  const { x0, z0, step, n } = req.rect;

  // One extra ring of samples outside the rect: both normal passes difference
  // CENTRALLY (see the header) and need one step beyond each edge.
  const RIM = 1;
  const ow = n + 2 * RIM;
  const own = new Float32Array(ow * ow * NC);
  height.sampleCuts(x0 - RIM * step, z0 - RIM * step, step, ow, own);
  const at = (i: number, j: number, c: number): number =>
    own[((j + RIM) * ow + (i + RIM)) * NC + c]!;

  // The parent ring's field on ITS OWN lattice (vertex step 2*step). The parent
  // height channel and the zw normals are read from it, so at every even texel
  // they equal what the parent node itself uploads - bit-for-bit, because it is
  // the same cut of the same field at the same world points. That identity IS the
  // CDLOD seam: the vertex shader morphs toward it, the fragment shader blends the
  // rim onto it.
  const m = (n - 1) / 2 + 1; // n is odd: the parent lattice over the rect
  const pw = m + 2 * RIM;
  const par = new Float32Array(pw * pw * NC);
  height.sampleCuts(x0 - RIM * 2 * step, z0 - RIM * 2 * step, 2 * step, pw, par);
  const atP = (ci: number, cj: number, c: number): number =>
    par[((cj + RIM) * pw + (ci + RIM)) * NC + c]!;

  const cm = coarseMap(n, m);
  const heights = buildHeight(x0, z0, step, n, cm, height, at, atP, shouldAbort);
  if (!heights) return null;
  const normals = buildNormals(step, n, m, cm, at, atP, shouldAbort);
  if (!normals) return null;
  return { key: req.key, height: heights.h, heightParent: heights.hp, normals, minY: heights.minY, maxY: heights.maxY };
}
