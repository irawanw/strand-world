/* treeBarkUniforms.ts - read the built oak's height/bark ranges into the tree uniform bag.
 * Purpose: keep the stand system's build/setup functions under the structure cap and give
 *   one place for the "height and bark come from the geometry, never a literal" rule.
 * Inputs: the built tree geometry and the bag to write. Outputs: none (mutates the bag).
 * How to change safely: keep the 12 m fallback for a geometry without aHeight. */
import * as THREE from 'three';

export function applyTreeHeightBarkDensity(geo: THREE.BufferGeometry, u: Record<string, THREE.IUniform>,
  leafDensity: number, maxDensity: number): number {
  const h = geo.getAttribute('aHeight') as THREE.BufferAttribute | undefined;
  const bk = geo.getAttribute('aBark') as THREE.BufferAttribute | undefined;
  u.uLeafHeight = { value: h ? (h.array as Float32Array)[0]! : 12 };
  const ba = bk ? (bk.array as Float32Array) : [0.4, 0.35, 0.3];
  u.uLeafBark = { value: new THREE.Vector3(ba[0]!, ba[1]!, ba[2]!) };
  u.uDensity = { value: Math.min(1, leafDensity / (maxDensity * 2.3)) };
  return u.uDensity.value as number;
}
