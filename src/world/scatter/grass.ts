/* grass.ts - the ground-cover field rules (GPU grass, moss tufts), CPU side:
 * pure data, no three.js. The renderer half is render/grass/grassSystem.ts.
 *
 * A blade is never stored: it is a hash of (patch index, slot), so the same
 * place grows the same grass forever. What the CPU sends per patch is a small
 * grid of the ground itself (grassPatch.ts). Files:
 *   grassField.ts  hashes, value noise, moss mask/bias (GLSL twins)
 *   grassPatch.ts  a patch's atlas blocks: cut heights, density, ground colour
 *   grassBlade.ts  one blade from (patch, slot) and the eye-patch census
 * This module re-exports all three, so callers import from one place. */
export * from './grassField';
export * from './grassPatch';
export * from './grassBlade';
