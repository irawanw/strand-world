/* mirrorCamera.test.ts - the oblique near plane must land ON the mirror plane
 * in BOTH clip conventions. GL [-1,1] puts it at NDC z = -1; WebGPU [0,1] at 0.
 * A wrong q.z/scale here clips the mirrored coast away (or lets the seabed into
 * the reflection), which only shows up as a missing band in the sea shot. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { MirrorCamera } from './mirrorCamera';

function ndcZ(system: THREE.CoordinateSystem): number {
  const src = new THREE.PerspectiveCamera(70, 16 / 9, 0.3, 20000);
  src.coordinateSystem = system;
  src.position.set(0, 5, 0);
  src.lookAt(0, 5, -10);
  src.updateMatrixWorld();
  const mirror = new MirrorCamera();
  mirror.update(src, 0, system);
  const clip = new THREE.Vector3(0, 0, -10).applyMatrix4(
    mirror.camera.projectionMatrix.clone().multiply(mirror.camera.matrixWorldInverse)
  );
  // Vector3.applyMatrix4 divides by w, so this is already NDC z.
  return clip.z;
}

describe('oblique mirror projection', () => {
  it('puts the GL clip plane at NDC z = -1', () => {
    expect(ndcZ(THREE.WebGLCoordinateSystem)).toBeCloseTo(-1, 4);
  });
  it('puts the WebGPU clip plane at NDC z = 0', () => {
    expect(ndcZ(THREE.WebGPUCoordinateSystem)).toBeCloseTo(0, 4);
  });
});
