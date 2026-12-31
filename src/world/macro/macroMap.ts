/* macroMap.ts - Macro field v1: the 1024² coarse height grid that the
 * geology pipeline (erosion P2.2, flow/rivers P2.4, height v2 P2.5) works on.
 *
 * Purpose: the low-frequency part of the world (continents + mountain ranges)
 * sampled on a fixed 16 m grid over the whole 16 km world. Erosion and flow need
 * a *grid* (neighbours, gradients, accumulation), which the analytic `H(x,z)`
 * cannot give cheaply; height v2 reads this field back with a Catmull-Rom filter
 * instead of re-running the low-frequency noise per vertex.
 *
 * Inputs: world seed, `MACRO_N`, world size. Outputs: a `MacroField` — one
 * Float32Array of metres above sea level, row-major (`idx = j*n + i`), stored at
 * texel CENTRES: world x = -worldSize/2 + (i + 0.5) * cell.
 * Invariants:
 *  - Values equal `HeightV1.macroAt()` (warp + continentalness + mountains,
 *    WITHOUT the 160 m detail octave) at those centres, so the macro field and
 *    `H` never disagree about where a ridge or a coast is.
 *  - Deterministic: the same seed gives a bit-identical buffer (no Math.random,
 *    no Date, no iteration-order dependence).
 *  - Range: [seaFloorM, plainsMaxM + mountainMaxM] — the detail term is excluded.
 *  - `sampleMacro` returns the stored value at a texel centre and is C1
 *    everywhere, so a mesh built from it shows no crease along cell lines.
 * How to change safely: changing the resolution or the interpolation filter
 * changes every downstream field — bump WORLD_VERSION (world/version.ts) so the
 * IndexedDB cache is invalidated. Keep this allocation-light and free of
 * DOM/Node APIs: it runs once per seed inside a worker and in vitest. */
import { LOD_V1 } from '../../config/terrain';
import { createHeightField } from '../height/createField';
import type { DemMap } from '../dem/demMap';

/** Grid edge: 1024 cells over 16384 m = 16 m per cell. */
export const MACRO_N = 1024;

export interface MacroField {
  /** cells per side */
  readonly n: number;
  /** world edge in metres (the field covers [-worldSize/2, +worldSize/2]) */
  readonly worldSizeM: number;
  /** metres above sea level, row-major (`j*n + i`), at texel centres */
  readonly heights: Float32Array;
}

/** Cell edge in metres (16 m at the default sizes). */
export function macroCellM(field: MacroField): number {
  return field.worldSizeM / field.n;
}

/** World X/Z of texel centre `i` (the lattice `sampleMacro` interpolates). */
export function macroAxis(field: MacroField, i: number): number {
  return -field.worldSizeM / 2 + (i + 0.5) * macroCellM(field);
}

/**
 * Bake the macro field for a seed. `onProgress(rowsDone, n)` is called once per
 * row so a worker can drive the loading screen; omit it in tests. The
 * base field costs n² `macroAt` calls — the acceptance bound is < 3 s in Node.
 * `dem` is the real elevation window: inside it the baked macro IS the
 * surveyed ground, so erosion, flow and the material bake agree with the surface
 * the player walks on (TERRAIN_GUIDE R1).
 */
export function buildMacroField(
  seed: number,
  n: number = MACRO_N,
  worldSizeM: number = LOD_V1.worldSizeM,
  onProgress?: (rowsDone: number, n: number) => void,
  dem: DemMap | null = null
): MacroField {
  const h = createHeightField(seed, dem);
  const heights = new Float32Array(n * n);
  const cell = worldSizeM / n;
  const half = worldSizeM / 2;
  for (let j = 0; j < n; j++) {
    const z = -half + (j + 0.5) * cell;
    const row = j * n;
    for (let i = 0; i < n; i++) {
      heights[row + i] = h.macroAt(-half + (i + 0.5) * cell, z);
    }
    onProgress?.(j + 1, n);
  }
  return { n, worldSizeM, heights };
}

/**
 * Height in metres at world (x, z): separable uniform Catmull-Rom (Cardy spline)
 * over the lattice — four taps along y for each of four columns, then four taps
 * along x. It interpolates the stored values and is C1, so a mesh sampled from
 * the field has no crease on cell lines. Outside the world the border row/column
 * is held; the player is clamped 200 m (12 cells) inside the edge, so the held
 * band is never walked on.
 */
export function sampleMacro(field: MacroField, x: number, z: number): number {
  const cell = macroCellM(field);
  // Continuous lattice coordinate: texel i sits at u = i, so the integer part is
  // the cell to the left and the fraction the position inside it.
  const u = (x + field.worldSizeM / 2) / cell - 0.5;
  const v = (z + field.worldSizeM / 2) / cell - 0.5;
  const i1 = Math.floor(u);
  const j1 = Math.floor(v);
  const fu = u - i1;
  const fv = v - j1;
  return catmull(
    column(field, i1 - 1, j1, fv),
    column(field, i1, j1, fv),
    column(field, i1 + 1, j1, fv),
    column(field, i1 + 2, j1, fv),
    fu
  );
}

/** Catmull-Rom down lattice column `i`, centred on row `j1` (taps j1-1..j1+2). */
function column(field: MacroField, i: number, j1: number, fv: number): number {
  const { n, heights } = field;
  const ci = clamp(i, n);
  const p0 = heights[clamp(j1 - 1, n) * n + ci]!;
  const p1 = heights[clamp(j1, n) * n + ci]!;
  const p2 = heights[clamp(j1 + 1, n) * n + ci]!;
  const p3 = heights[clamp(j1 + 2, n) * n + ci]!;
  return catmull(p0, p1, p2, p3, fv);
}

/** Uniform Catmull-Rom through p1..p2 (t in [0,1]); p0/p3 set the tangents. */
function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  return (
    p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)))
  );
}

function clamp(i: number, n: number): number {
  return i < 0 ? 0 : i >= n ? n - 1 : i;
}

/**
 * Gradient (dh/dx, dh/dz) in metres per metre of the interpolated macro surface,
 * written into `out[0..1]`. Central difference at h = cell/4: the filter is C1,
 * so this converges and never straddles a crease. Used by erosion (flow
 * direction) and the biome fields.
 */
export function macroGradient(field: MacroField, x: number, z: number, out: Float32Array): void {
  const h = macroCellM(field) * 0.25;
  out[0] = (sampleMacro(field, x + h, z) - sampleMacro(field, x - h, z)) / (2 * h);
  out[1] = (sampleMacro(field, x, z + h) - sampleMacro(field, x, z - h)) / (2 * h);
}
