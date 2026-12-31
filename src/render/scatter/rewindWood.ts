/* rewindWood.ts - put the oak wood's triangle winding back in line with its normals.
 * Purpose: measured on the 3060, 93-98 % of the SOTM wood triangles were wound against their own
 *   vertex normals. WebGPU draws the wood DoubleSide, so every visible face counted as a back
 *   face and the shader's frontFacing flip turned the normal round: sunlit bark went dark and
 *   the side away from the sun went bright.
 * Inputs: the wood-only index attributes (bark index + LOD prefixes; levels may share one array).
 * Output: each underlying array re-wound in place exactly once.
 * How to change safely: never pass an index that includes leaf triangles (cards rely on their
 *   own facing). */
import type * as THREE from 'three';

/** Swap two corners of every triangle, once per underlying array. */
export function rewindWood(idx: ReadonlyArray<THREE.BufferAttribute | undefined>): void {
  const seen = new Set<ArrayLike<number>>();
  for (const a of idx) {
    if (!a || seen.has(a.array)) continue;
    seen.add(a.array);
    const v = a.array as Uint32Array | Uint16Array;
    for (let t = 0; t + 2 < v.length; t += 3) { const k = v[t + 1]!; v[t + 1] = v[t + 2]!; v[t + 2] = k; }
    a.needsUpdate = true;
  }
}
