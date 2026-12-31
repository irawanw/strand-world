/* sotmRungReview.ts - R4 rung 2..5 lab review: load the deployed atlas and draw the impostor in
 * place of the pack mesh (moved out of sotmOakSystem for its file cap; behaviour unchanged).
 * Inputs: the rung, the tree's height (bake radius rule), its frame centre, the scene/camera,
 *   the owner list and a hook that chains a per-frame call onto the system's tick.
 * Outputs: the impostor mesh (the caller may isolate it). */
import type * as THREE from 'three';

export async function mountRungReview(o: { rung: 2 | 3 | 4 | 5; heightM: number; centre: THREE.Vector3;
  scene: THREE.Scene; camera: THREE.Camera; owned: Array<{ dispose(): void }>;
  chainTick: (f: () => void) => void }): Promise<THREE.Mesh> {
  const { mountRungImpostor } = await import('../../lab/poc/impostorReview');
  const R = Math.max(o.heightM * 0.6, 4), c = o.centre;
  console.info('[imprung] centre=' + c.toArray().map((v) => v.toFixed(2)) + ' R=' + R.toFixed(2));
  const { imp } = mountRungImpostor({ rung: o.rung, x: c.x, z: c.z,
    y: c.y, radius: R, prefix: `${import.meta.env.BASE_URL}packs` });
  o.scene.add(imp.mesh); o.owned.push(imp);
  o.chainTick(() => imp.setCamera(o.camera, c));
  return imp.mesh;
}
