/* fade.ts - OAK3-LOD L2: a per-leaf SHORT area-preserving swap inside a 2 s tree-level fade.
 * Purpose: the L1b long morph made both tiers ~half size mid-fade, so the crown "breathed"
 * (covered area ∝ s² -> 0.5²+0.5² = half). Each leaf now swaps at its own staggered instant
 * over a short window, keeping s_leave² + s_arrive² == 1 at every instant.
 * Inputs: fade progress t (0..1 of fadeS), from/to tiers, stable leaf hash h, tier to sample.
 * Outputs: that tier's scale for this leaf (0..1). The shader mirrors these lines exactly.
 * Invariants: only ~SWAP_WINDOW of leaves are mid-swap in any frame; at t>=1 target owns all.
 * How to change safely: keep tree.vert.glsl lodScale() in step with these three lines. */
export const SWAP_WINDOW = 0.06;  // leaf's own morph = 6 % of fadeS (~0.12 s at 2 s)
export const SWAP_MARGIN = 0.06;  // first/last 6 % of the fade have no swap

export function lodLeafScale(t: number, from: number, to: number, h: number, tier: number,
  window = SWAP_WINDOW, margin = SWAP_MARGIN): number {
  if (from === to) return tier === to ? 1 : 0; // settled: target tier owns every leaf
  const ts = margin + (1 - 2 * margin) * h; // stable per-leaf swap instant inside the fade
  const u = Math.min(1, Math.max(0, (t - ts) / window));
  const w = u * u * (3 - 2 * u);
  const s = tier === from ? Math.sqrt(1 - w) : tier === to ? Math.sqrt(w) : 0;
  return s;
}
