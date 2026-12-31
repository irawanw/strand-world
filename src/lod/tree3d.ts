/* lod/tree3d.ts - the P2 card-free 3D-tree spike, every knob in one typed block
 * (docs/arch/P2_TREE3D_BRIEF.md). Behind `?tree3d=1` only: with the flag off no
 * number here reaches a draw.
 *
 * The rule (Cook, Halstead, Planck, Ryu, "Stochastic Simplification of Aggregate
 * Detail", Pixar SIGGRAPH 2007): a crown is many small leaf quads; far away draw a
 * random SUBSET (a prefix of ONE seeded rank order, so a nearer LOD is a superset
 * of a farther one), scale each kept leaf up to hold the crown's screen area, and
 * pull leaf colour toward the crown mean (the contrast correction). Past the draw
 * edge every kept leaf SHRINKS smoothly to zero - never a per-tree coin.
 *
 * The three buckets are drawRange prefixes of the SAME geometry (plus one
 * simplified-bark copy for `far`), so the CPU "LOD" never changes what a tree IS -
 * only how many of its leaves are submitted. The shader's kept fraction f(d) is
 * continuous; each bucket additionally caps the fraction at its own prefix, and
 * ramps that cap down to the next bucket's cap over the final `overlapM` before
 * its exit, so the handover cannot pop (the leaving bucket shrinks exactly the
 * leaves the next bucket will not submit).
 *
 * How to change safely: every number here is read at BOOT (geometry + material
 * build) except the draw edge, which `setFades` writes per frame. A change moves
 * the buckets AND the shader together - both read this object, there is no second
 * copy. Re-run the fly probe (`tools/lod_probe.mjs --mode fly`) after moving an
 * edge: the gate is zero visible form changes. */

export const TREE3D_V1 = {
  /** The mid/far bucket edge, metres: `mid` runs lodM..midM, `far` midM..drawM. */
  midM: 300,
  /** Both bucket edges overlap by this much, both drawing (the brief's 20 m). */
  overlapM: 20,
  /** The leaf prefix of the mid / far buckets, a share of the leaves (by rank). */
  capMid: 0.35,
  capFar: 0.12,
  /* f(d): the kept leaf fraction, 1 below fullM, midF at midM, farF at farF_M,
   * 0 at the draw edge (drawM x budget scale), smoothstep between anchors. */
  fullM: 60,
  midF: 0.35,
  farF_M: 700,
  farF: 0.12,
  /** The rank band a leaf shrinks over as the kept fraction passes its rank. */
  rankBand: 0.05,
  /** The area-keep leaf scale-up cap: 1/sqrt(f) would explode at f -> 0. */
  gainCap: 2.5,
  /** Simplified-bark target: a share of the bark triangles (meshoptimizer),
   * max error m. P2c step 2: 10 % (was 25 %) - twigs are sub-pixel at 300 m+,
   * and the MID bucket now draws this bark too (its drawRange is a prefix of
   * the far geometry), which is where the P2b mid cost (~2000 bark tris/tree)
   * lived. */
  barkTargetFrac: 0.10,
  barkErrorM: 0.01,
  /** P2d step 1: the far bark drops every triangle thinner (altitude onto its
   * longest edge) than this many metres. The edge-collapse simplifier leaves
   * ~8 coincident-vertex slivers per variant; a 1 m x 1 mm triangle rasterizes
   * as a dotted hairline at 100-300 m (the P2c white ground lines). 5 cm is
   * under a pixel at 300 m, so no silhouette is lost. */
  barkSliverM: 0.05
} as const;

/** The knob block as plain numbers (a copy with recomputed values is a legal
 * tuning; the literal types of `as const` would forbid one). */
export type Tree3dTuning = { readonly [K in keyof typeof TREE3D_V1]: number };

/** The piecewise-smooth kept-leaf fraction f(d) - the CPU mirror of the shader
 * (tree.vert.glsl `t3KeepF`). `edgeM` is drawM x scale. Pure: unit-tested. */
export function leafKeepF(
  d: number,
  t: Tree3dTuning = TREE3D_V1,
  edgeM: number
): number {
  if (d <= t.fullM) return 1;
  if (d >= edgeM) return 0;
  const ss = (x: number, a: number, b: number): number => {
    const u = Math.min(1, Math.max(0, (x - a) / Math.max(b - a, 1e-3)));
    return u * u * (3 - 2 * u);
  };
  if (d < t.midM) return 1 + (t.midF - 1) * ss(d, t.fullM, t.midM);
  if (d < t.farF_M) return t.midF + (t.farF - t.midF) * ss(d, t.midM, t.farF_M);
  return t.farF * (1 - ss(d, t.farF_M, edgeM));
}

/** The bucket's own cap at distance d: `cap`, ramping to `capNext` over the
 * final overlap before the bucket exits (shader mirror: `t3Cap`). */
export function leafCapEff(
  d: number,
  cap: number,
  capNext: number,
  rampStartM: number,
  rampEndM: number
): number {
  const u = Math.min(1, Math.max(0, (d - rampStartM) / Math.max(rampEndM - rampStartM, 1e-3)));
  return cap + (capNext - cap) * (u * u * (3 - 2 * u));
}

/** The fraction of the crown's leaves a shader actually draws at d, for one
 * bucket: the kept fraction f, capped by the bucket's (ramped) prefix. */
export function leafDrawnFrac(
  d: number,
  cap: number,
  capNext: number,
  rampStartM: number,
  rampEndM: number,
  edgeM: number,
  t: Tree3dTuning = TREE3D_V1
): number {
  return Math.min(leafKeepF(d, t, edgeM), leafCapEff(d, cap, capNext, rampStartM, rampEndM));
}

/** The leaf's shrink factor `k` about `aLeafC`: the CPU mirror of the shader's
 * `clamp(s * gain, 0.0, uLeafTune.z)`. Past `gainCap` a leaf quad is a streak
 * across the field, not a leaf - the test sweeps every d and rank to prove it. */
export function leafShrinkK(
  d: number, rank: number, edgeM: number,
  cap: readonly [number, number, number, number],
  t: Tree3dTuning = TREE3D_V1
): number {
  const f = leafKeepF(d, t, edgeM);
  const g = leafDrawnFrac(d, cap[0], cap[1], cap[2], cap[3], edgeM, t);
  const band = Math.max(t.rankBand, 1e-4);
  const s = Math.min(1, Math.max(0, (g * (1 + t.rankBand) - rank) / band));
  const gain = Math.min(t.gainCap, 1 / Math.sqrt(Math.max(f, 0.05)));
  return Math.min(t.gainCap, Math.max(0, s * gain));
}
