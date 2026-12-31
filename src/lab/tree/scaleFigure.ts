/* scaleFigure.ts - OAK3-N12: a neutral 1.75 m human and a labelled height pole beside the tree.
 * Purpose: make the SIZE of a 12/18/25 m oak legible. No real person, no downloaded asset.
 * Inputs: a THREE scene, the trunk base, the grown tree's top height and the live camera.
 * Outputs: a group in the scene plus a DOM overlay with the pole's metre marks.
 * Invariants: the figure is exactly 1.75 m tall and stands on the ground; labels are DOM,
 * never text geometry. How to change safely: keep HEIGHT_M and the mark step in one place. */
import * as THREE from 'three';

export const HUMAN_HEIGHT_M = 1.75;
const MARK_M = 5;

export interface ScaleFigure {
  update(camera: THREE.Camera, trunk: [number, number]): void;
  setVisible(on: boolean): void;
  dispose(): void;
}

const matte = (): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ color: 0x9a9a94, roughness: 0.9, metalness: 0 });

function capsule(radius: number, length: number, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(radius, length, 3, 8), matte());
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** Add the figure + pole and return an updater for the camera-facing placement and DOM labels. */
export function createScaleFigure(scene: THREE.Scene, topM: number, overlay: HTMLElement): ScaleFigure {
  const group = new THREE.Group();
  const body = capsule(0.15, 0.62, 0, 1.02, 0);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 8), matte());
  head.position.y = 1.55; head.castShadow = head.receiveShadow = true;
  const legL = capsule(0.065, 0.5, -0.09, 0.43, 0);
  const legR = capsule(0.065, 0.5, 0.09, 0.43, 0);
  const armL = capsule(0.05, 0.48, -0.24, 1.02, 0);
  const armR = capsule(0.05, 0.48, 0.24, 1.02, 0);
  armL.rotation.z = armR.rotation.z = 0.12;
  group.add(body, head, legL, legR, armL, armR);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, Math.max(1, topM), 6), matte());
  pole.position.set(0.75, Math.max(1, topM) / 2, 0);
  pole.castShadow = pole.receiveShadow = true;
  group.add(pole);
  const marks: Array<{ y: number; el: HTMLDivElement }> = [];
  for (let y = MARK_M; y <= topM; y += MARK_M) {
    const tick = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.04), matte());
    tick.position.set(0.75, y, 0);
    group.add(tick);
    const el = document.createElement('div');
    el.textContent = `${y} m`;
    el.style.cssText = 'position:fixed;color:#fff;font:12px system-ui;text-shadow:0 1px 2px #000;pointer-events:none;transform:translate(-50%,-50%)';
    overlay.appendChild(el);
    marks.push({ y, el });
  }
  scene.add(group);

  const v = new THREE.Vector3();
  let width = 1600, height = 900;
  return {
    setVisible(on) {
      group.visible = on;
      for (const mk of marks) mk.el.style.display = on ? 'block' : 'none';
    },
    update(camera, trunk) {
      const cp = camera.position;
      const dx = cp.x - trunk[0], dz = cp.z - trunk[1];
      const len = Math.hypot(dx, dz) || 1;
      group.position.set(trunk[0] + (dx / len) * 1.5, 0, trunk[1] + (dz / len) * 1.5);
      group.rotation.y = Math.atan2(dx, dz); // face the camera
      group.updateMatrixWorld();
      width = window.innerWidth; height = window.innerHeight;
      for (const mk of marks) {
        v.set(0.75, mk.y, 0).applyMatrix4(group.matrixWorld).project(camera);
        mk.el.style.left = `${((v.x + 1) / 2) * width}px`;
        mk.el.style.top = `${((1 - v.y) / 2) * height}px`;
        mk.el.style.display = v.z > 1 ? 'none' : 'block';
      }
    },
    dispose() {
      scene.remove(group);
      group.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
      for (const mk of marks) mk.el.remove();
    },
  };
}
