/* vegShadowTsl.ts - the WebGPU twin of lib/shadow.glsl for generated plant stages.
 * Purpose: the GLSL shadow chain (shadowTaps/shadowCascade/sunShadowAt) uses
 * sampler2DShadow and mat4 function parameters, which three's GLSL->TSL
 * transpiler cannot lower. The generator therefore strips that block and routes
 * vegKeyAt/vegShadowKey here, to the SAME compare-sampler implementation the
 * terrain already uses. GLSL stays the source of truth for the call sites and
 * the maths is shared with shadowTsl.ts rather than retyped.
 * Inputs: world position, geometric normal, positive view depth ( metres ).
 * Outputs: the sun coverage multiplier in [0,1].
 * Invariants: TERRAIN_TSL is synced once per frame by syncTerrainTsl(); these
 * nodes are read, never written here. uShadowParams.w == 0 (sun down / bench
 * hide) makes sunShadowAtTsl return 1 with no compare fetch.
 * How to change safely: keep lib/shadow.glsl and shadowTsl.ts in step; do not
 * add a second cascade fit here. */
import type { Node } from 'three/webgpu';
import { TERRAIN_TSL } from '../tsl/terrainSharedTsl';
import { sunShadowAtTsl } from '../tsl/shadowTsl';

/** How much of the sun reaches this world point, for a plant fragment. */
export function vegSunShadow(
  world: Node<'vec3'>,
  n: Node<'vec3'>,
  viewZ: Node<'float'>
): Node<'float'> {
  return sunShadowAtTsl(world, n, viewZ, TERRAIN_TSL);
}
