/* splatTop.ts - the shared tail of the two splat selections.
 * Purpose: `splatInto` (world/materials/splat.ts, the CPU bake) and `topFromTable`
 * (world/materials/splatTable.ts, the CPU mirror of the GPU rule loop) pick their top-K
 * layers independently and must then turn the raw scores into layer weights THE SAME WAY,
 * or the baked splat map and the shader's live choice disagree.
 * Inputs: the caller's `layers`/`weights` scratch (written in best-first order), the count
 * `n` that made it past the weight floor, and the raw sum of their scores.
 * Outputs: the count written, with `weights` normalised to 1.
 * Invariants: `n === 0` (nothing fit, or everything scored 0) writes layer 0 with weight 1:
 * the shader must never blend nothing, and grass is layer 0 by table order; a row below the
 * floor is DROPPED, not given a share, which is what keeps a 0.02 contribution from costing
 * a texture fetch.
 * How to change safely: both callers must still agree - splatTable.test.ts sweeps one
 * against the other, so run it after any change here. */

/** Shared tail of `splatInto` and `topFromTable` (splatTable.ts): nothing past
 * the floor falls back to grass (layer 0, weight 1); otherwise normalise. */
export function finishTop(layers: Int32Array, weights: Float32Array, n: number, sum: number): number {
  if (n === 0) {
    layers[0] = 0;
    weights[0] = 1;
    return 1;
  }
  for (let i = 0; i < n; i++) weights[i] = weights[i]! / sum;
  return n;
}

