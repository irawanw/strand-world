/* isolateReview.ts — impmatch support: hide the whole scene except the target tree so the
 * plate's alpha mask is the plant silhouette. Caller can install the hide function per frame. */
import * as THREE from 'three';

export function isolateTree(scene: THREE.Scene, keep: readonly THREE.Object3D[],
  install?: (hide: () => void) => void): void {
  const set = new Set<THREE.Object3D>(keep);
  const hide = (): void => { for (const c of scene.children) if (!set.has(c)) c.visible = false; };
  hide();
  console.info(`[isolate] kept ${keep.length} objects of ${scene.children.length}; visible=${keep.filter((k) => k.visible).length}`);
  scene.background = new THREE.Color(0, 0, 0);
  if (install) install(hide);
}
