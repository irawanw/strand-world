/* coverArm.ts - the `?gCover=1` grass-cover cost arm (docs/G8_PERF.md L3).
 * The ground pays full hex anti-repeat and all four splat layers even where a
 * dense sward already hides it: past a few metres a pixel with gd > threshold
 * is mostly blades, so the ground texture there reads only through the gaps.
 * This arm drops the hex anti-repeat and the 3rd/4th splat layers on exactly
 * those pixels - the biggest measured ground-cost lever under grass (the L3
 * stage matrix: "under grass cover (gd > 0.5): no hex, no slots 3-4").
 * Inputs: none (pure tunables). Output: COVER_V1 read by App/terrainMaterial.
 * Units: gd is unitless 0..1, nearM/farM metres. Invariant: flag off =>
 * uCoverArm.x == 0, the groundFades branch never fires, flags-off golden.
 * How to change safely: keep coverThresh high enough that only well-covered
 * pixels cut (a 0.3 threshold strips detail from half-bare gaps that still show
 * soil); nearM >= ~2 m keeps the near band (where a gap is many px wide) full.
 * PARKED (measured 11-05, bench/2026-11-05_g8l3cover*): the far cap is
 * load-bearing - uncapped, the cut ran to the horizon and changed the vista/mid
 * ground 39-47% (blades too sparse to hide it). Banded [5,25] the near cams are
 * free (~0 ms saved) but the terrain cam still changes 22.6% because the current
 * sward is too sparse to hide the cut: the ms it can save is entangled with the
 * far ground it visibly flattens. Re-evaluate once the near-band sward is dense;
 * do NOT default-on. */

export interface CoverArm {
  /** grass share (gd) above which the ground is treated as hidden */
  coverThresh: number;
  /** view depth (m) below which the arm never cuts (near band full quality) */
  nearM: number;
  /** view depth (m) above which the arm never cuts: past here the blades are
   * too sparse to hide the ground, so the far/vista ground keeps full detail */
  farM: number;
  /** `?gCheap=1`: view depth (m) inside which a dense-sward pixel drops to the
   * stored floor colour (the blade ring: past it the sward is sub-pixel) */
  cheapRadiusM: number;
  /** `?gCheap=1`: grass share above which that pixel counts as fully covered */
  cheapCoverThresh: number;
}

/** v1: cut where more than half the pixel is grass, 5-25 m - the band where
 * near blades still hide the ground; past 25 m the sward is sub-pixel and the
 * ground shows through the gaps (golden: vista/mid cams changed 39-47 % when the
 * cut ran to the horizon), so the far/vista ground keeps hex and slots 3-4. */
export const COVER_V1: CoverArm = {
  coverThresh: 0.5,
  nearM: 5,
  farM: 25,
  cheapRadiusM: 30,
  cheapCoverThresh: 0.5
};
