/* nearHeadInstances.ts - the per-instance block every near-head mesh shares.
 * Purpose: the real head and the dome's own caps are TWO instanced draws of the
 *   SAME plants, so both carry the same six attributes - the forb instance block,
 *   copied straight out of the forb buffers by nearHeadSystem.ts. Allocating and
 *   flagging them in one place is what stops the two meshes drifting apart (a
 *   head whose caps got a different seat is the bug this prevents).
 * Inputs: the InstancedBufferGeometry to fill and the instance capacity.
 * Outputs: the live Float32Arrays the system writes each frame, with the matching
 *   attributes attached (DynamicDrawUsage, instanceCount 0 until the first fill).
 * Invariants: the attribute NAMES are the contract with forb.vert.glsl,
 *   forbHead.vert.glsl and forbCaps.vert.glsl; the capacity is fixed, so a refill
 *   never reallocates a buffer mid-walk; aXZ is metres, aBase.y the stem length,
 *   aSize.z the head diameter, aIdx the stem's slot in the shared template.
 * How to change safely: a new instance attribute lands HERE, in every near shader
 *   and in the picker (nearHeadSystem.ts fillHeadInstances) together. */
import * as THREE from 'three';
import { syncHeadInstances } from './nearHeadGeometryTsl';

/** the six live arrays one near-head draw writes per frame */
export interface NearHeadInstances {
  iXZ: Float32Array;
  iBase: Float32Array;
  iSize: Float32Array;
  iNrm: Float32Array;
  iSeed: Float32Array;
  iIdx: Float32Array;
}

/** the instance block plus the geometry that owns it */
export interface NearHeadDraw extends NearHeadInstances {
  bgeo: THREE.InstancedBufferGeometry;
}

const NAMES = ['aXZ', 'aBase', 'aSize', 'aNrm', 'aSeed', 'aIdx'] as const;

/** Allocate the six attributes on `bgeo` for `maxHeads` plants and hand back the
 * arrays the system fills. */
export function createNearHeadInstanceBlock(
  bgeo: THREE.InstancedBufferGeometry,
  maxHeads: number
): NearHeadDraw {
  const iXZ = new Float32Array(maxHeads * 2);
  const iBase = new Float32Array(maxHeads * 4);
  const iSize = new Float32Array(maxHeads * 4);
  const iNrm = new Float32Array(maxHeads * 2);
  const iSeed = new Float32Array(maxHeads);
  const iIdx = new Float32Array(maxHeads);
  const widths = [2, 4, 4, 2, 1, 1];
  const arrays = [iXZ, iBase, iSize, iNrm, iSeed, iIdx];
  NAMES.forEach((name, i) => {
    const attr = new THREE.InstancedBufferAttribute(arrays[i]!, widths[i]!);
    bgeo.setAttribute(name, attr);
  });
  bgeo.instanceCount = 0;
  return { bgeo, iXZ, iBase, iSize, iNrm, iSeed, iIdx };
}

/** Flag every instance attribute dirty after the system refilled the arrays. */
export function touchNearHeadInstances(bgeo: THREE.InstancedBufferGeometry): void {
  // On WebGPU the six attributes share one interleaved buffer: copy the CPU
  // arrays into it before flagging it dirty (WebGL keeps its own layout).
  syncHeadInstances(bgeo);
  for (const name of NAMES) bgeo.getAttribute(name).needsUpdate = true;
}
