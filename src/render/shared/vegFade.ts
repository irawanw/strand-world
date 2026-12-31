/* vegFade.ts - the maths of the vegetation dissolve, in one place.
 * Purpose: every streamed kind fades the same way on the CPU side: a band
 * [lo, lo+width) over which the shader's ordered dither (lib/dither.glsl) eats
 * the object, and a PAIR of bands for an LOD crossfade (one program dissolves
 * out where the next fades in). Those three lines were copied into
 * treeMaterial, bushMaterial and scatterMaterial; they live here now, so a
 * guard like the 1 m floor can never fix only two of the three.
 * Inputs: metres. Outputs: band edges/widths, or fresh `{ value }` uniform
 * slots named exactly as the shaders declare them (uFade / uFadeIn).
 * Invariants: a width of 0 would divide by zero in the shader's smoothstep -
 * `fadeBandM` floors at 1 m (the agreed guard). The far edge never starts
 * before the crossfade: `farFadeLo` clamps to `lodM`.
 * How to change safely: the shader contract is (lo, width) in eye-space metres
 * for BOTH slots; renaming a slot means the same rename in the tree/bush GLSL. */
import * as THREE from 'three';

/** The narrowest dissolve the shaders accept (m): width 0 divides by zero. */
export function fadeBandM(widthM: number): number {
  return Math.max(1, widthM);
}

/** Where the far dissolve starts: the last `bandM` before `drawM`, but never
 * earlier than the crossfade's own start `lodM`. */
export function farFadeLo(lodM: number, drawM: number, bandM: number): number {
  return Math.max(lodM, drawM - bandM);
}

/** A fresh pair of fade uniforms - ONE `{value}` object per material, written
 * by the kind's `setFades`, never rebuilt per frame. */
export function makeFadeUniforms(): {
  uFade: { value: THREE.Vector2 };
  uFadeIn: { value: THREE.Vector2 };
} {
  return {
    uFade: { value: new THREE.Vector2(0, 1) },
    uFadeIn: { value: new THREE.Vector2(0, 0) }
  };
}
