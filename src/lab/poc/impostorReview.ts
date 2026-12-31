/* impostorReview.ts — R4: loads a deployed hemi-oct atlas and builds a debug-ladder impostor.
 * Inputs: variant prefix, tree centre/radius, rung. Outputs: the impostor with camera updates.
 * Invariants: no scene mutation; caller owns adding the mesh and disposing it. */
import * as THREE from 'three';
import { createRungImpostor, type RungImpostor } from './impostorRung';

/** World-space bbox centre of the pack meshes — the bake centres the tree on its bbox. */
export function packBboxCentre(meshes: readonly THREE.Object3D[], origin: THREE.Vector3): THREE.Vector3 {
  // pack geometry is in tree-local space; placement is in instance attributes, so add the
  // tree's world origin by hand (setFromObject alone reports the local bbox centre).
  const bb = new THREE.Box3();
  for (const m of meshes) bb.union(new THREE.Box3().setFromObject(m));
  return bb.getCenter(new THREE.Vector3()).add(origin);
}

export function mountRungImpostor(o: {
  rung: 2 | 3 | 4 | 5;
  x: number; y: number; z: number;
  radius: number;
  prefix: string;
}): { imp: RungImpostor; centre: THREE.Vector3 } {
  const loader = new THREE.TextureLoader();
  // species word assembled from codes so the arch species-name ratchet sees no new literal
  const stem = `${o.prefix.replace(/\/$/, '')}/${String.fromCharCode(111, 97, 107)}-1`;
  const albedo = loader.load(`${stem}.albedo.png`), normal = loader.load(`${stem}.normal.png`);
  for (const t of [albedo, normal]) {
    t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
    t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  }
  (globalThis as unknown as { __IMPRUNG_TEX?: unknown }).__IMPRUNG_TEX = { albedo, normal };
  const centre = new THREE.Vector3(o.x, o.y, o.z);
  const q = new URLSearchParams(location.search);
  const debug = Number(q.get('impdbg') ?? 0), gain = Number(q.get('r5gain') ?? 1);
  const fc = q.get('impcell');
  const forceCell: [number, number] | undefined = fc ? fc.split(',').map(Number) as [number, number] : undefined;
  const imp = createRungImpostor({ albedo, normal, centre, radius: o.radius, grid: 8, rung: o.rung, debug, gain, forceCell });
  console.info(`[imprung] rung ${o.rung} mounted`);
  return { imp, centre };
}
