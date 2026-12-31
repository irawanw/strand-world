/* camMath.ts - ONE source of truth for the R1c camera (playbook 4.10 correctness fix):
 * viewProj (WebGPU 0..1 depth) and its inverse, from pose [x,y,z,yaw,pitch]. Uses three's
 * Matrix4 (r186) for the well-tested projection/inverse math instead of a hand-rolled one.
 * Column-major arrays (three's .elements) go straight into WGSL mat4x4f uniforms.
 */
import * as THREE from 'three';

export interface CamMat { viewProj: Float32Array; invViewProj: Float32Array; origin: Float32Array }

/** Build viewProj + inverse from pose; fov 70, near 0.1, far 10000. Returns Float32Array(16). */
export function makeCam(pose: readonly [number, number, number, number, number], w: number, h: number): CamMat {
  const [px, py, pz, yaw, pitch] = pose;
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  const eye = new THREE.Vector3(px!, py!, pz!);
  const fwd = new THREE.Vector3(-sy * cp, sp, -cy * cp);
  // Straight-down/up: world-up is parallel to the view, use a stable alternate up hint.
  const upHint = Math.abs(fwd.y) > 0.999 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  // three's Matrix4.lookAt returns the camera-to-WORLD rotation R (columns = right/up/back).
  // The view matrix is R^T * T(-eye); omitting the transpose breaks every pitched camera.
  const rot = new THREE.Matrix4().lookAt(eye, eye.clone().add(fwd), upHint);
  const view = rot.clone().transpose().multiply(new THREE.Matrix4().makeTranslation(-eye.x, -eye.y, -eye.z));
  // WebGPU depth 0..1: makePerspective takes FRUSTUM BOUNDS AT THE NEAR PLANE, not tan(FOV/2)
  // (three's Matrix4.makePerspective computes x = 2*near/(right-left)). For a 70° vertical FOV
  // the bounds are near*tan(35°); passing 0.7 directly gave an effective ~171° FOV and made
  // every projected object ~10x too small (caught by the R2 rung b0 box projection).
  const near = 0.1;
  const halfH = near * Math.tan(70 * Math.PI / 360);
  const halfW = halfH * (w / h);
  const proj = new THREE.Matrix4().makePerspective(-halfW, halfW, halfH, -halfH, near, 10000, THREE.WebGPUCoordinateSystem);
  const vp = proj.clone().multiply(view);
  return {
    viewProj: new Float32Array(vp.elements),
    invViewProj: new Float32Array(vp.clone().invert().elements),
    origin: new Float32Array([px!, py!, pz!])
  };
}

/** World point -> pixel (x,y) + NDC z, for tests/culling (inverse of the shader ray). */
export function project(c: CamMat, p: readonly [number, number, number], w: number, h: number): [number, number, number] {
  const v = new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(new THREE.Matrix4().fromArray(c.viewProj));
  return [(v.x * 0.5 + 0.5) * w, (1 - (v.y * 0.5 + 0.5)) * h, v.z];
}
