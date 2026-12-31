/* oakLeafLod.ts - OAK1-L10a: which leaf LOD tier the crown draws, and its index list.
 *
 * WHY THIS EXISTS. L10a made every leaf geometry, but the first version put all three tiers in one
 * index and let the VERTEX SHADER clip the ones the camera distance said were wrong. That cuts
 * raster work only: the GPU still ran 5.3M vertices a frame and `full` cost +2.9 ms (the planner's
 * diff also showed `full` pixel-identical to L9, because the sprite cards were still drawn on top).
 * So the tier is chosen on the CPU by camera distance and only the ACTIVE tier is submitted.
 *
 * THE PART THAT KEEPS "NO POP". A single tier would pop when the camera crosses 8 m or 30 m, so
 * inside the fade band the two tiers are submitted TOGETHER and the shader's dithered band weight
 * cross-fades them leaf by leaf (a leaf's hash comes from its card centre, so which leaves switch
 * early is stable). Outside the band one tier is drawn and the other is not submitted at all, which
 * is where the saving is.
 *
 * Invariants: bark is always in the list (the crown is drawn in one call), a leaf vertex is
 * identified by `aRank < -0.5` and its tier by `-aRank - 1`, and sprite cards (aPart 1 with
 * aRank >= -0.5) are NEVER in a list - the lab draws no picture of a leaf.
 * How to change safely: keep the tier count at 3 and the ranks at -1/-2/-3 (oakLeaf.ts writes
 * them), and keep the bands monotonic (near < mid) or the overlap test picks two wrong tiers. */
import * as THREE from 'three';

export interface LeafLodRow {
  lodNear: number; lodMid: number; lodFade: number;
  /** OAK3-5c: the MACRO tier lives inside lodMacro (< 0.5 m). Optional: a caller without
   * these fields (the game, the old test row) keeps the original three-tier behaviour. */
  lodMacro?: number | undefined;
  macroFade?: number | undefined;
}

/** L5: size-scaled band distances. A 6 m oak's 0.4 m shoot cluster reaches 1 px at ~185 m,
 *  half the 12 m reference's 370 m. The pixel rule scales linearly with the tree's size s. */
export function scaleLodRow(o: LeafLodRow, s: number): LeafLodRow {
  if (s === 1) return o;
  return { ...o, lodNear: o.lodNear * s, lodMid: o.lodMid * s,
    lodMacro: o.lodMacro === undefined ? undefined : o.lodMacro * s };
}

/** The tiers to draw for a camera `d` metres from the crown: one, or two inside a fade band. */
export function pickTiers(d: number, o: LeafLodRow): number[] {
  const w = Math.max(0.01, o.lodFade);
  const macro = o.lodMacro ?? 0;
  if (macro > 0) {
    const mw = Math.max(0.01, o.macroFade ?? 0.1);
    if (d <= macro - mw) return [3];
    if (d < macro + mw) return [3, 0];
  }
  if (d <= o.lodNear - w) return [0];
  if (d < o.lodNear + w) return [0, 1];
  if (d <= o.lodMid - w) return [1];
  if (d < o.lodMid + w) return [1, 2];
  return [2];
}

/** What to put in `uLeaf3dBands` for those tiers: (nearEnd, midEnd, fade). One tier gets bands that
 * keep it fully on, so nothing is clipped and the crown never thins; two tiers get the real bands,
 * which is where the dithered cross-fade happens. */
export function tierBands(tiers: number[], o: LeafLodRow): [number, number, number, number] {
  // The fourth component is the macro end; the shader's macro fade is a fixed 0.12 m.
  // 1e9 means "this tier is not in the band", i.e. always on for the submitted tier.
  if (tiers.includes(3)) {
    if (tiers.length === 1) return [1e9, 1e9, 1, 1e9];
    return [o.lodNear, o.lodMid, Math.max(0.01, o.lodFade), o.lodMacro ?? 0];
  }
  if (tiers.length === 1) {
    if (tiers[0] === 0) return [1e9, 1e9, 1, 0];
    if (tiers[0] === 2) return [-1e9, -1e9, 1, 0];
    return [-1e9, 1e9, 1, 0];
  }
  return [o.lodNear, o.lodMid, Math.max(0.01, o.lodFade), 0];
}

/** The draw index for `tiers`: every bark triangle (the trunk and branches always draw) plus the
 * leaf triangles of those tiers. Sprite cards are skipped - they are the picture the user rejected. */
export function tierIndex(geo: THREE.BufferGeometry, tiers: number[]): THREE.BufferAttribute {
  const ap = geo.getAttribute('aPart') as THREE.BufferAttribute;
  const rank = geo.getAttribute('aRank') as THREE.BufferAttribute | undefined;
  const idx = geo.getIndex()!;
  const out: number[] = [];
  for (let i = 0; i < idx.count; i += 3) {
    const v = idx.getX(i)!;
    const part = Math.round(ap.getX(v)!);
    const r = rank ? rank.getX(v)! : 0;
    if (part === 1) {
      if (r > -0.5) continue; // a sprite card
      if (!tiers.includes(Math.round(-r - 1))) continue; // a leaf of another tier
    } else if (part !== 0) continue; // ground marks and anything else are not the crown
    out.push(v, idx.getX(i + 1)!, idx.getX(i + 2)!);
  }
  return new THREE.BufferAttribute(new Uint32Array(out), 1);
}
