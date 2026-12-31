/* cutsTsl.ts — the LOD cut blend as TSL nodes (WG2a).
 * Purpose: the WebGPU twin of `shaders/lib/cuts.glsl` (+ `world/height/cuts.ts`, the
 * CPU twin). The vertex stage samples three baked cut channels of the ONE height field
 * and blends them by the LIVE camera distance; the fragment stage blends the three
 * matching normal grids so the shade follows the surface the mesh actually drew.
 * Invariant (R1/R2): the blend weights are pure functions of world position and the
 * camera, so a shared lattice point answers one height to every node that draws it -
 * that is what keeps the ring borders from cracking. The nesting (outer mid->low,
 * inner full->mid) is cuts.glsl's, and mixing the OTHER way is algebraically different.
 * Inputs: `h` = vec3 of the three channels, world XZ, camera XZ, uCuts = (near1, far1,
 * near2, far2) metres.
 * How to change safely: change cuts.glsl, cuts.ts and this file together; heightProbe.ts
 * compares the drawn mesh with the CPU blend */
import { float, mix, normalize, smoothstep } from 'three/tsl';
import type { Node } from 'three/webgpu';

/** 1 at `near`, 0 at `far`. */
const cutFade = (
  d: Node<'float'>,
  near: Node<'float'>,
  far: Node<'float'>
): Node<'float'> => float(1).sub(smoothstep(near, far, d));

/** the drawn height, metres (cuts.glsl `cutsBlend`). */
export function cutsBlendTsl(
  h: Node<'vec3'>,
  worldXZ: Node<'vec2'>,
  camXZ: Node<'vec2'>,
  cuts: Node<'vec4'>
): Node<'float'> {
  const d = worldXZ.sub(camXZ).length();
  const fullToMid = cutFade(d, cuts.x, cuts.y);
  const midToLow = cutFade(d, cuts.z, cuts.w);
  return mix(h.z, mix(h.y, h.x, fullToMid), midToLow);
}

/** the same blend for the three baked normals, renormalised (cuts.glsl `cutsBlendN`). */
export function cutsBlendNTsl(
  nFull: Node<'vec3'>,
  nMid: Node<'vec3'>,
  nLow: Node<'vec3'>,
  worldXZ: Node<'vec2'>,
  camXZ: Node<'vec2'>,
  cuts: Node<'vec4'>
): Node<'vec3'> {
  const d = worldXZ.sub(camXZ).length();
  const fullToMid = cutFade(d, cuts.x, cuts.y);
  const midToLow = cutFade(d, cuts.z, cuts.w);
  return normalize(mix(nLow, mix(nMid, nFull, fullToMid), midToLow));
}
