/* impostorBake.ts - the far-impostor bake layout and its coverage reference (data only).
 * grid x grid hemi-octahedral views of cellPx texels each. cellPx is a power of two so every
 *   mip level stays inside its view (no bleed between neighbouring views); one texel should be
 *   no bigger than one screen pixel at the mesh -> impostor hand-off (veryBig: ~215 px tall at
 *   93 m on 1080p, its crown spans ~85 % of the 256 px view).
 * coverageRef: the leaf-coverage cut the impostor uses at mip 0; deeper mips get their own cut
 *   that keeps the same covered fraction (Castano, "Computing Alpha Mipmaps").
 * How to change safely: rebake every pack (the runtime reads grid/px from each pack's meta). */
export const IMPOSTOR_BAKE = {
  grid: 12,
  cellPx: 256,
  coverageRef: 0.5,
  /** mip levels the coverage table covers (log2(256) = 8; deeper levels reuse the last). */
  coverageLevels: 8,
} as const;
