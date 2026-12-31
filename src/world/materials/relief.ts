/* relief.ts - the smooth landform surface the moisture field reads (PM3b).
 * Purpose: answer "how far does this point stand above (or sink below) the country
 * around it", which is what makes a wet patch follow a valley instead of floating over
 * the map as a noise blob.
 * Why not the raw height field: its detail octaves put 1-3 m of noise on EVERY sample,
 * so a difference of four raw samples moves faster per metre than the splat can follow
 * (measured 0.037 moisture units/m, and fields.test.ts pins the moisture field under
 * 0.01/m because a faster field draws a hard wet/dry line at walking height). The fix
 * is to ask the height field for its MACRO term - `macroAt`, the landform without the
 * walkable detail - and evaluate that on a coarse lattice. (Until T0 this asked
 * `heightAt(x, z, filterStep)`; that argument is gone, because under TERRAIN_GUIDE
 * R1/R2 the field has one surface and the only filter is the camera distance, which a
 * camera-independent bake must never borrow.)
 * Layout: nodes at every multiple of `spacingM` in x and z (a GLOBAL lattice, not a
 * tile-relative one), each one `surface(i*spacing, j*spacing)`, memoised in a Map;
 * `at(x, z)` is the bilinear of the four nodes around the point, `relief(x, z)` is `at`
 * minus the mean of the four `at`s one spacing away along the axes. Both the bake
 * (workers/fieldJob.ts) and a CPU splat query call this same object, which is the whole
 * parity story: one function, two callers.
 * Inputs: a landform sampler (metres -> metres above sea) and the spacing in metres.
 * Outputs: `at()` metres above sea, `relief()` metres above/below the local mean.
 * Invariants: pure function of (height field, spacing, x, z) - no Math.random, no world
 * size needed (nodes are created on demand; the whole 16 km world at 240 m is 69^2 of
 * them, so the cache stays tiny), no dependence on evaluation order.
 * How to change safely: `spacingM` is the smallest basin the field can see. Under
 * ~200 m it starts tracking ridges instead of valleys and the moisture field stops
 * being smooth; raising it costs only node count. Keep it a sane multiple of the field
 * bake's texel step if you want the bake to stay cache-friendly. */

/** Node keys are packed into one safe integer: (i + OFF) * SPAN + (j + OFF), with
 * |i|, |j| < 2^21 at 240 m spacing = +/-500 km of world, far past the 16 km domain. */
const KEY_OFF = 2_097_152;
const KEY_SPAN = 4_194_304;

export class MacroRelief {
  private readonly nodes = new Map<number, number>();

  constructor(
    /** The landform surface: callers pass `HeightField.macroAt` (continentalness +
     * mountains + strata, no walkable detail). Since T0 the height field has ONE
     * surface and a distance fade (TERRAIN_GUIDE R1/R2) whose argument is a camera,
     * not a lattice step - and this relief must not depend on a camera at all (the
     * bake is camera-independent). Asking for the macro term is the honest version
     * of what the old `heightAt(x, z, filterStep)` approximated. */
    private readonly surface: (x: number, z: number) => number,
    readonly spacingM: number
  ) {}

  /** One landform lattice node, computed once and kept. */
  private node(i: number, j: number): number {
    const key = (i + KEY_OFF) * KEY_SPAN + (j + KEY_OFF);
    let v = this.nodes.get(key);
    if (v === undefined) {
      const s = this.spacingM;
      v = this.surface(i * s, j * s);
      this.nodes.set(key, v);
    }
    return v;
  }

  /** The band-limited surface at (x, z): bilinear over the four nodes around it. */
  at(x: number, z: number): number {
    const s = this.spacingM;
    const gx = Math.floor(x / s);
    const gz = Math.floor(z / s);
    const fx = x / s - gx;
    const fz = z / s - gz;
    const a = this.node(gx, gz);
    const b = this.node(gx + 1, gz);
    const c = this.node(gx, gz + 1);
    const d = this.node(gx + 1, gz + 1);
    return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
  }

  /** Metres above (positive) or below (negative) the mean of the four points one
   * spacing away along the axes: a crest, a flat, a hollow. */
  relief(x: number, z: number): number {
    const s = this.spacingM;
    const ring =
      this.at(x + s, z) + this.at(x - s, z) + this.at(x, z + s) + this.at(x, z - s);
    return this.at(x, z) - 0.25 * ring;
  }
}
