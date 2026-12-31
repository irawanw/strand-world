/* canopyVolume.ts - OAK3-N13 H2: a cheap dark inner canopy behind the real leaves.
 * Purpose: a real oak's clump cores are opaque; drawing every leaf to achieve that is too
 *  expensive. A sample of the PLACED interior leaf positions gets a small dark shell each, so
 *  the sky holes between leaves close and the ground shadow gains a dense core, while the outline
 *  stays made only of real leaves.
 * Inputs: the placed leaves, the blade albedo, the row.
 * Outputs: one instanced mesh in the scene + setSeason() for the live season sliders.
 * Invariants: a shell sits ON a leaf, so it can never extend past the crown; winter hides it.
 * How to change safely: tune shellCount/shellM/albedoGain in config/oakLab.ts, never here. */
import * as THREE from 'three';
import { OAK_CANOPY_VOLUME } from '../../config/oakLab';
import type { LeafInstance } from '../../render/veg/tree/leaves';

export interface PhenoLook { leafFrac: number; sizeFrac: number; turnFrac: number;
  green: readonly number[]; turned: readonly number[] }

export interface CanopyVolume {
  readonly tris: number;
  readonly shells: number;
  setSeason(p: PhenoLook): void;
  setVisible(on: boolean): void;
  dispose(): void;
}

export function createCanopyVolume(scene: THREE.Scene, items: readonly LeafInstance[],
  colour: readonly number[], sinkY: number): CanopyVolume {
  const row = OAK_CANOPY_VOLUME;
  // Sample twice the target: we skip sunlit outer leaves, keeping only shaded interior ones.
  const step = Math.max(1, Math.floor(items.length / (row.shellCount * 2)));
  const centres: THREE.Vector3[] = [];
  for (let i = 0; i < items.length && centres.length < row.shellCount; i += step) {
    const it = items[i]!;
    if (it.light > 0.65 && i + 1 < items.length) continue;
    centres.push(new THREE.Vector3(it.p[0], it.p[1], it.p[2]));
  }
  const n = centres.length;
  const geo = new THREE.IcosahedronGeometry(1, row.detail);
  // Unlit: the lab's STUDIO_GAIN is ~36, so a lit surface would blow this dark shell white.
  const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(
    colour[0]! * row.albedoGain, colour[1]! * row.albedoGain, colour[2]! * row.albedoGain) });
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  mesh.frustumCulled = false;
  mesh.castShadow = true; // H2: dense core shadow, real leaves dapple the edge
  mesh.receiveShadow = false;
  mesh.position.y = -sinkY;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const apply = (fr: number, sf: number): void => {
    s.setScalar(Math.max(1e-4, row.shellM * fr * sf));
    for (let k = 0; k < n; k++) { m.compose(centres[k]!, q, s); mesh.setMatrixAt(k, m); }
    mesh.instanceMatrix.needsUpdate = true;
  };
  apply(1, 1); if (n > 0) scene.add(mesh);
  const green = mat.color.clone(), turned = new THREE.Color();
  let wanted = true, leafOn = true;
  return {
    tris: (geo.getIndex()?.count ?? 0) / 3 * n, shells: n,
    setSeason(p) {
      apply(p.leafFrac, p.sizeFrac);
      leafOn = p.leafFrac > 0.05;
      mesh.visible = wanted && leafOn;
      turned.setRGB(p.turned[0]! * row.albedoGain, p.turned[1]! * row.albedoGain, p.turned[2]! * row.albedoGain);
      mat.color.copy(green).lerp(turned, p.turnFrac);
    },
    setVisible(on) { wanted = on; mesh.visible = on && leafOn; },
    dispose() { scene.remove(mesh); geo.dispose(); mat.dispose(); }
  };
}
