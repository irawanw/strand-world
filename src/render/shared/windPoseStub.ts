/* windPoseStub.ts - Q0: identity wind-pose uniforms for a backend with no pose pass.
 * Purpose: with WIND_POSE defined, tree.vert.glsl ALWAYS fetches uPoseQ/uPoseT/uNodeAxis,
 * even when uTreeWind = 0. WebGPU has no WebGL-render-target WindPoseService, so give it
 * 1x1 float textures holding the identity quaternion and zero translation. mix(p, p, 0)
 * is exactly p: the tree is rigid, with no rubber treeSway branch and no detaching leaves.
 * Inputs: none. Outputs: the six pose IUniforms, shared by the hero and every stand material.
 * Invariants: the textures are RGBA32F, nearest, NoColorSpace - data, never colour.
 * How to change safely: per-branch motion (wind > 0) is a later proposal; keep uTreeWind 0
 * on WebGPU and the pose identity here. */
import * as THREE from 'three';

function dataTex(rgba: readonly number[]): THREE.DataTexture {
  const t = new THREE.DataTexture(new Float32Array([...rgba]), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Identity pose: the quaternion is (0,0,0,1); translation and node axis are zero. */
export function poseStubUniforms(): Record<string, THREE.IUniform> {
  return {
    uPoseQ: { value: dataTex([0, 0, 0, 1]) },
    uPoseT: { value: dataTex([0, 0, 0, 0]) },
    uNodeAxis: { value: dataTex([0, 0, 0, 0]) },
    uPoseCopies: { value: 1 },
    uPoseRows: { value: 1 },
    uTreeWind: { value: 0 },
  };
}
