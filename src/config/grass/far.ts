/* far.ts - the far shell (`?gFar=1`): the ground shell past the blade cut.
 * The shell stage (shaders/ground/groundShell.glsl) parallax-marches a tiled
 * tip field instead of drawing blades; the FAR mode bakes real blade-tip
 * strokes (render/grass/shellBake.ts) instead of radial cones and moves the
 * blade cut from 20 m to cutM, so the ground shader carries the meadow colour
 * earlier while the band's near fade still sits under the blades.
 * How to change safely: cutM must stay >= the shell band's full-on distance
 * (16 m in groundShell.glsl) + a few metres of overlap, or the swap shows as
 * a ring; strokes may cross the cell they sprout from - the bake splats each
 * tuft across the tile seam (3x3 wrapped copies), so wrap stays exact at any
 * length, but a much longer blade steals its neighbour's ground. */

export interface FarShell {
  /** Blade field cut (m) with the far shell on (`?gShell` alone cuts 20 m). */
  cutM: number;
  /** Blade strokes baked per tuft (a clump, not one cone). */
  bladesPerTuft: number;
  /** Stroke length, fraction of the tuft influence radius R (R ~ 3.6 cm at
   * the default tile, so 1.2 is a ~4.5 cm blade). */
  bladeLenF: number;
  /** Stroke half-width at the root, in texels; tapers to 30 % at the tip. */
  bladeWidthPx: number;
  /** Tip height at the blade root, fraction of the tuft height (taper end). */
  tipKeepF: number;
}

export const FAR_V1: FarShell = {
  /* 25 m: past the near lattice and the dense tiers' inner border, inside
   * the shell band's full-on range (16 m), and 5 m past the `?gShell` cut -
   * the extra metres of real blades are what the worm's-eye frame reads. */
  cutM: 25,
  bladesPerTuft: 7,
  bladeLenF: 1.2,
  bladeWidthPx: 1.6,
  tipKeepF: 0.15
};
