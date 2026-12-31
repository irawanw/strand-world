/* treeCopies.ts - OAK3-LOD L3f: ?count=N tree copies for the marginal-cost probe.
 * Plain-Mesh parts (the far shell) share ONE InstancedMesh draw across all copies; instanced
 * leaf/wood parts still clone (their per-leaf instance buffers cannot be batched into one draw
 * without a full merge - left for the game's BatchedMesh path). */
import * as THREE from 'three';

export function makeCopies(scene: THREE.Scene, parts: readonly THREE.Object3D[], count: number): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  if (count <= 1) return out;
  const pos = (k: number): [number, number, number] => [(k % 10 - 4.5) * 30, 0, -Math.floor(k / 10) * 30];
  const regular = parts.filter((p) => p instanceof THREE.Mesh && !(p.geometry as THREE.InstancedBufferGeometry).isInstancedBufferGeometry);
  for (const p of regular) {
    const src = p as THREE.Mesh;
    const im = new THREE.InstancedMesh(src.geometry, src.material, count);
    const m = new THREE.Matrix4();
    for (let k = 0; k < count; k++) {
      const [x, , z] = pos(k);
      m.makeTranslation(x + src.position.x, src.position.y, z + src.position.z);
      im.setMatrixAt(k, m);
    }
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false; im.castShadow = src.castShadow; im.receiveShadow = src.receiveShadow;
    scene.add(im); out.push(im);
  }
  const instanced = parts.filter((p) => !regular.includes(p));
  for (let k = 1; k < count; k++) {
    const [x, , z] = pos(k);
    for (const p of instanced) {
      const c = p.clone(); c.position.set(p.position.x + x, p.position.y, p.position.z + z);
      scene.add(c); out.push(c);
    }
  }
  return out;
}
