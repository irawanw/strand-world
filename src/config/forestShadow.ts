/**
 * forestShadow.ts - the forest's own sun shadow (SI forest in the game and the SI pages).
 *
 * Two depth maps drawn by src/rtlab/si/forestSunPass.ts and read by shaders/si/forestSun.wgsl
 * (crowns + SI ground) and render/rtHybrid/forestShadowShare.ts (game terrain):
 *   near = a small map that follows the camera, snapped to its texel grid (re-drawn every frame);
 *   far  = one map fitted around the whole forest, re-drawn only when the sun moves.
 * Every number here changes what is on screen or what a frame costs; see docs/TUNING.md
 * "Forest shadow". Query overrides compare values without a rebuild (read once at boot).
 * The distances (near half-width, far fit margin) are in lod/forestShadowReach.ts.
 */
import { urlParam } from '../core/urlQuery';

const num = (key: string, fallback: number): number => {
  const raw = urlParam(key);
  const v = Number(raw);
  return raw !== null && Number.isFinite(v) && v > 0 ? v : fallback;
};

export const FOREST_SHADOW_V1 = {
  /** Near map size, texels (square). Higher = sharper near shadows, more cost EVERY frame (the
   * near map is re-drawn each frame). Range 512-2048. Query ?fsunNearPx=. */
  nearMapPx: num('fsunNearPx', 1024),
  /** Far map size, texels (square), covering the whole forest (~1.9 km): 4096 = ~0.46 m texels.
   * Lower = far crowns lose their own shade and ground shadows fade (1024 = ~1.85 m: none visible).
   * Cost = memory (size^2 * 4 B, twice: SI + the terrain copy) and one draw per sun move, not per
   * frame. Range 1024-8192. Query ?fsunFarPx=. */
  farMapPx: num('fsunFarPx', 4096),
  /** Depth bias, fixed part, m. Higher = less self-shadow acne on crowns, but shadows start
   * further from the trunk. Range 0.02-0.5. Shared by the crown/SI-ground and terrain samplers. */
  biasM: 0.1,
  /** Depth bias, per texel of the map (the slope cover). Range 0.5-3. Shared like biasM. */
  biasTexels: 1.5,
} as const;
