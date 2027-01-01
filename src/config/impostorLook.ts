/* impostorLook.ts - HAB H1e 2/2: the far stand impostor's relight data.
 * Purpose: the shipped uShade/uTint constants were hand-tuned for the old hero lighting;
 *   after the H1e size fix the SOTM-baked impostor measured ~30% darker than the L2 mesh.
 * Inputs: none (data). Outputs: FAR_IMPOSTOR_LOOK { shade, tint }.
 * Measurements (3060, 900x520, same tree/pose/sun, background-subtracted crown means):
 *   30 m mesh [102.9,117.2,44.9], impostor [61.0,95.8,14.6]  -> ratio [1.687,1.224,3.075]
 *   45 m mesh [107.9,121.2,43.9], impostor [60.2,96.9,13.4]  -> ratio [1.792,1.251,3.276]
 *   mean ratio [1.74,1.24,3.18]; first correction [1.15,1.24,1.34] left red 11-17 % low
 *   (30 m mesh/imp [1.11,1.05,0.95], 45 m [1.17,1.08,0.94]); final nudge x1.14 R, x1.065 G,
 *   x0.95 B -> [1.31,1.32,1.27] so both distances sit within the 8 % bar.
 * Invariants: applied ONLY on the ?far=1 path; the single/hero impostor keeps 0.29 /
 *   (0.66,1,0.42). How to change safely: re-measure both distances, never guess a tint. */
import { pageSearch } from '../core/pageSearch';
export const FAR_IMPOSTOR_LOOK = {
  shade: 0.29,
  tint: [1.31, 1.32, 1.27] as const
} as const;

/** A pack baked from the stand's OWN material (bakeFromStand: aux atlas present) is lit by the
 *  mesh's shadeTree (impShadeTree), so the old pack's ratio above (~0.38x) does not apply.
 *  Measured (3060, one tree, fwLod 0/2/4, 40 m, t 8.4 h, leaf-masked crown mean RGB):
 *  L0 mesh [96.8,118.7,36.2], L2 [97.8,119.7,36.5], impostor at identity [120.1,142.2,49.6]
 *  -> mesh/impostor [0.81,0.83,0.73]: the WebGL bake's leaf albedo is a little brighter and
 *  bluer than the WebGPU mesh's. How to change safely: re-run tools pairlook at 40 m. */
export const STAND_BAKE_LOOK = { shade: 1, tint: [0.81, 0.83, 0.73] as const } as const;

/** A 'vec3' stand bake stores the albedo the mesh lights (tint and straw included) and is lit by the
 *  mesh's own maths per leaf spread: nothing to correct, so its look is identity. */
const VEC3_LOOK = { shade: 1, tint: [1, 1, 1] as const } as const;

/** PT tree field (ProcThreeTree 'ptOak' bake): the impostor reads brighter than the L2 mesh it
 *  hands off to. Measured 12-14 (3060, c1 cam, 25-60 m crowns, leaf-masked mean RGB, mesh vs
 *  impostor-only ?ptMeshM=0): mesh [66.7,80.7,26.3] L 73.8, impostor [78.7,96.8,31.7] L 88.3; the uniform scales albedo BEFORE the
 *  relight + tonemap, so the on-screen ratio is weaker: shade 0.65 -> L 69.3, 0.72 -> L 74.6 (match).
 *  ?ptImpShade=<f> overrides for re-measuring. How to change safely: re-measure, never guess.
 *  Re-measured 12-17 (user "LOD tree different shading"; L1/L2 leaf-lite now keeps the ORM):
 *  far cam (40 m up, 40-80 m crowns), tree-masked luma vs a no-tree shot, ?ptLv forcing one
 *  level: L0 72.2, L1 71.5, L2 71.3; impostor 0.72 -> 75.7, 0.68 -> 73.2; 0.66 -> ~71.9. */
export const PT_TREE_IMPOSTOR_SHADE_OLD = 0.66;
/** user 12-18: the PT tree impostor relights with the PT leaf mesh's own maths (impostorPtLight.ts);
 *  user 12-31: and takes the mesh's sun shadow, crown AO and leaf grade (impostorBlendTsl), so its look
 *  is the mesh's leafTint and shade 1. The tuned shades (0.56, a row per species) only matched in one
 *  light: in the shade the far crowns stayed sunlit. ?impOldLight=1 restores them for A/B. */
const PT_TREE_IMPOSTOR_SHADE_1231 = 0.56;
const q = (k: string): string | null => typeof location === 'undefined' ? null : new URLSearchParams(pageSearch()).get(k);
export function setPtTreeFarLook(u: Record<string, { value: unknown }> | undefined,
  leafTint: readonly [number, number, number], oldShade?: number): void {
  if (!u?.uShade) return;
  const forced = Number(q('ptImpShade') ?? NaN), old = q('ptImpOld') === '1';
  const light = q('impOldLight') !== '1' && q('canopy') !== '0' && !old;
  u.uShade.value = Number.isFinite(forced) ? forced : old ? PT_TREE_IMPOSTOR_SHADE_OLD : light ? 1 : oldShade ?? PT_TREE_IMPOSTOR_SHADE_1231;
  if (light) (u.uTint?.value as { set(x: number, y: number, z: number): void } | undefined)?.set(...leafTint);
}

/** PT ground plants ('ptGround' bake). 1f9bc2d5 set 2 "from the code" (the near leaf draws
 *  texture x tint x 2, the bake drops the x2) and checked it only in flowerlab, whose lights
 *  are not the game's U uniforms - in game the impostor relight is far brighter than the near
 *  leaf, the same reason the PT oak needs 0.66 from the same bake. Measured 12-17 in game
 *  (3060, meadow cam, the same two moor-scrub bushes masked, mesh via ?gpNearBudget=4 vs
 *  impostor via ?gpNearBudget=0&gpImpShade=f): mesh luma 90-95; impostor 2 -> 152,
 *  1 -> 115, 0.7 -> 97, 0.62 -> 91, 0.55 -> 85. Lupine leaves at flowerclose agree (2 = pale
 *  mint, 0.62 = the mesh's green). ?gpImpShade=<f> re-measures. */
const PT_GROUND_LOOK = { shade: 0.62, tint: [1, 1, 1] as const } as const;
/** The relight for a loaded far pack: identity for a vec3 stand bake, the measured one otherwise. */
export function impostorLookFor(pack: { aux?: unknown; meta?: { kind?: string; atlas?: { normalEnc?: string } } }): {
  shade: number; tint: readonly [number, number, number] } {
  if (pack.meta?.kind === 'ptGround') return PT_GROUND_LOOK;
  if (pack.meta?.atlas?.normalEnc === 'vec3') return VEC3_LOOK;
  return pack.aux ? STAND_BAKE_LOOK : FAR_IMPOSTOR_LOOK;
}
