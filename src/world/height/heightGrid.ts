/* heightGrid.ts - the lattice samplers over a HeightField: the fixed-coordinate
 * grids the bakes write. Split out of height.ts (one concept per file: height.ts
 * is the field, this is the sampling lattice on top of it).
 *
 * Inputs: any HeightField (HeightV1 in production, a synthetic ramp in tests),
 * an origin, a step and an output array. Outputs: `sampleGridInto` fills
 * out[j*n + i] = heightAt(x0 + i*step, z0 + j*step, cut); `sampleCutsInto` fills
 * out[(j*n + i)*3 + cut] for all three cuts in one pass.
 *
 * Invariants (the R1 seam rules, see height.ts header): coordinate arithmetic is
 * fixed (x0 + i*step), so adjacent grids whose origins are x0 + (n-1)*step share
 * edge values bit-for-bit; `step` sets sample positions ONLY - a cut is a
 * property of the point, not of the lattice, so two grids of different `step`
 * agree at every shared point. Whatever sawtooth survives is measured by
 * render/terrain/aliasing.ts.
 *
 * How to change safely: keep the coordinate expressions exactly `x0 + i*step` /
 * `z0 + j*step` - any reassociation (fma, origin-relative indexing) breaks the
 * bit-for-bit edge agreement and re-cracks the tile seams. The interleaved
 * 3-channel layout is the terrain bake's contract (workers/terrainJob.ts). */
import { CUT_FULL, type HeightCut } from './cuts';
import type { HeightField } from './height';

/** out[j*n + i] = field.heightAt(x0 + i*step, z0 + j*step, cut). */
export function sampleGridInto(
  field: HeightField,
  x0: number,
  z0: number,
  step: number,
  n: number,
  out: Float32Array,
  cut: HeightCut = CUT_FULL
): void {
  for (let j = 0; j < n; j++) {
    const z = z0 + j * step;
    const row = j * n;
    for (let i = 0; i < n; i++) {
      out[row + i] = field.heightAt(x0 + i * step, z, cut);
    }
  }
}

/** out[(j*n + i)*3 + cut] - the whole lattice, all three cuts, one pass. This
 * is the bake's primitive (workers/terrainJob.ts): one pass, one allocation. */
export function sampleCutsInto(
  field: HeightField,
  x0: number,
  z0: number,
  step: number,
  n: number,
  out: Float32Array
): void {
  for (let j = 0; j < n; j++) {
    const z = z0 + j * step;
    for (let i = 0; i < n; i++) {
      field.cutsAt(x0 + i * step, z, out, (j * n + i) * 3);
    }
  }
}
