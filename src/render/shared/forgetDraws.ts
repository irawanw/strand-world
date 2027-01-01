/* forgetDraws.ts - lets go of everything the renderer keeps to draw some objects.
 * Purpose: three keeps one draw record per object, material and pass until the material or the OBJECT says
 *   'dispose'; a plain Mesh never does, so a mesh on a shared material stays in memory with its geometry.
 * Inputs: objects that will not be drawn again. Outputs: none.
 * Invariants: the objects themselves are untouched; drawing one again only builds its record anew.
 * How to change safely: call it when the objects leave for good, after they are out of the scene. */
import type { Object3D } from 'three';

export function forgetDraws(...objects: readonly Object3D[]): void {
  for (const o of objects) o.dispatchEvent({ type: 'dispose' } as never);
}
