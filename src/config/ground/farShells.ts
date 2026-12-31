/* farShells.ts - PT.14: far-grass terrain shells (60-600 m), the fur pass.
 * (In config/ground, not config/grass: the ground family must not import the
 * blades family's folders - arch_check crossFamily; cf. farSward.ts here.)
 * Purpose: past ~60 m a blade is sub-pixel; what reads at distance is a fuzzy
 * silhouette against the sky, fine parallax grain and dark blade bases. The
 * shells redraw the COARSE far terrain mesh a few times (render/terrain/
 * terrainShellTsl.ts), each layer offset along the terrain normal and
 * alpha-tested by the shellBake STROKE tip field - heights are the terrain's
 * own, so nothing floats and no CPU streaming exists here.
 * Inputs: nothing (pure data). Outputs: FAR_SHELL_V1.
 * Invariants: shells are a height field - no blade width anywhere, so grass
 * is never fat; uTipTileM is SHELL_TILE_M (1.2 m) x tileScale, the far grain.
 * How to change safely: one number per line; band edges must overlap the real
 * blades' dissolve (75-100 m) and the far sward's gate (600 m+). */

import { GRASS_V1 } from '../grass';

export interface FarShellV1 {
  /** shell layers per node (one instanced draw per node, never +N draws) */
  shells: number;
  /** shell stack height above the terrain, metres (the grass height) */
  heightM: number;
  /** tip-texture repeat = SHELL_TILE_M x this (far grain is coarser than near) */
  tileScale: number;
  /** inner fade band [full-on start, blades-gone] metres (smoothstep in) */
  bandInM: readonly [number, number];
  /** outer fade band [fade start, gone] metres (smoothstep out) */
  bandOutM: readonly [number, number];
}

export const FAR_SHELL_V1: FarShellV1 = {
  shells: 3,
  heightM: 0.25,
  tileScale: 8,
  bandInM: [80, 160],
  bandOutM: [350, 450]
};

/** World metres per tip-texture repeat at the far grain: shellBake's
 *  SHELL_TILE_M (1.2 m) x tileScale. Kept numeric here (config stays data-only). */
export const FAR_SHELL_TILE_M = 1.2 * FAR_SHELL_V1.tileScale;

/** Blade palette mean M = 0.7 lush + 0.3 straw (linear RGB) - the same mean
 *  meadowLook.ts uses for the meadow LODs, computed here so ground-family
 *  files need not import config/grass (crossFamily). */
export const FAR_SHELL_BLADE_MEAN: readonly [number, number, number] =
  [0, 1, 2].map((k) => 0.7 * GRASS_V1.grass.lushColour[k]! + 0.3 * GRASS_V1.grass.strawColour[k]!) as [number, number, number];
