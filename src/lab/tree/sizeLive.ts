/* sizeLive.ts - OAK3-N14b: live size = reference scale + birth-reveal of N11c fill years, with a
 * 0.5 s eased camera refit so a big crown never leaves the frame.
 * Purpose: a plain geometric scale made big trees sparse and small trees a dense blob. The lab
 *  builds the MAX tree once; this module hides the youngest (fill) shoots at small sizes.
 * Inputs: the three.js camera + controls, and a poseFor(heightM, crownWidthM) callback.
 * Outputs: a shared uBirth uniform, a setSize(h) action and a per-frame update(dt).
 * Invariants: the ease is a smoothstep over FADE_S (never a pop); both endpoints are valid poses.
 * How to change safely: keep FADE_S >= 0.5 and make poseFor scale BOTH height and width. */
import * as THREE from 'three';

export interface LabPose { pos: [number, number, number]; look: [number, number, number]; fovDeg: number }
const FADE_S = 0.5;

export interface SizeLive {
  setSize(heightM: number, birth: number): void;
  update(dt: number): void;
  easing(): boolean;
}

export function createSizeLive(birthU: { value: number }, camera: THREE.PerspectiveCamera,
  controls: { target: THREE.Vector3; update(): void },
  poseFor: (heightM: number) => LabPose): SizeLive {
  let ease: { from: LabPose; to: LabPose; t: number } | null = null;
  const now = (): LabPose => ({ pos: [camera.position.x, camera.position.y, camera.position.z],
    look: [controls.target.x, controls.target.y, controls.target.z], fovDeg: camera.fov });
  return {
    setSize(heightM, birth) {
      birthU.value = birth;
      ease = { from: now(), to: poseFor(heightM), t: 0 };
    },
    update(dt) {
      if (!ease) return;
      ease.t = Math.min(1, ease.t + Math.min(0.1, dt) / FADE_S);
      const u = ease.t * ease.t * (3 - 2 * ease.t);
      const p = ease.from, n = ease.to;
      camera.position.set(
        THREE.MathUtils.lerp(p.pos[0], n.pos[0], u),
        THREE.MathUtils.lerp(p.pos[1], n.pos[1], u),
        THREE.MathUtils.lerp(p.pos[2], n.pos[2], u));
      controls.target.set(
        THREE.MathUtils.lerp(p.look[0], n.look[0], u),
        THREE.MathUtils.lerp(p.look[1], n.look[1], u),
        THREE.MathUtils.lerp(p.look[2], n.look[2], u));
      camera.fov = THREE.MathUtils.lerp(p.fovDeg, n.fovDeg, u);
      camera.updateProjectionMatrix();
      controls.update();
      if (ease.t >= 1) ease = null;
    },
    easing: () => ease !== null
  };
}
