/* colourStats.ts - running mean and standard deviation of RGB samples.
 * Purpose: the ONE accumulator behind two callers that used to copy the same
 * six sums: `layerMeans` (the GPU material pack, in linear light) and
 * `tools/check_variant_hue.mjs` (sRGB bytes straight off the PNG, in Node). A mean
 * and a spread must be computed the same way in both, or the hue gate and the
 * shader's far colour can disagree about a variant.
 * Inputs: `add(r, g, b)` per sample, in whatever space the caller decodes to
 * (linear for the pack, sRGB bytes for the tool - each caller documents its space).
 * Outputs: `mean()` and `sd()`, the latter sqrt(E[x^2] - E[x]^2) floored at 0.
 * Invariants: the floor matters - the two sums are large and close, so a flat
 * slice can round a few ulp below zero and sqrt would return NaN, which the
 * shader would then propagate into every texel of that material. `n` is clamped
 * to 1 so an empty set returns zero instead of NaN.
 * How to change safely: keep this pure (no three.js, no DOM, no imports) - Node
 * imports this `.ts` file directly with its type stripping, and Vite bundles the
 * same file for the app. A Node import must spell the `.ts` extension; TS imports
 * the module by its bare path. */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export class ColourStats {
  private r = 0;
  private g = 0;
  private b = 0;
  private sr = 0;
  private sg = 0;
  private sb = 0;
  private n = 0;

  add(r: number, g: number, b: number): void {
    this.r += r;
    this.g += g;
    this.b += b;
    this.sr += r * r;
    this.sg += g * g;
    this.sb += b * b;
    this.n++;
  }

  mean(): Rgb {
    const n = Math.max(this.n, 1);
    return { r: this.r / n, g: this.g / n, b: this.b / n };
  }

  /** Per-channel spread, floored at zero (see the header). */
  sd(): Rgb {
    const n = Math.max(this.n, 1);
    const m = this.mean();
    const spread = (sq: number, mean: number): number =>
      Math.sqrt(Math.max(sq / n - mean * mean, 0));
    return { r: spread(this.sr, m.r), g: spread(this.sg, m.g), b: spread(this.sb, m.b) };
  }
}
