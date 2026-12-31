/* forbTemplate.ts - the MAX-form forb plant template: one InstancedBufferGeometry
 * whose vertex shader builds every part from (part, t, side) attributes.
 * Purpose: a dandelion varies per plant (leaf count, stem count, head size), so
 * the template carries the MAXIMUM part budget and the shader collapses the
 * unused parts per instance (aPart/aIdx/aT/aSide), keeping the whole field in
 * ONE instanced draw.
 * Inputs: `FORBS_V1.geometry` (the same numbers forb.vert.glsl's
 * construction assumes) and the instance cap.
 * Outputs: `ForbTemplate` - the geometry plus the live instance arrays and
 * their attributes; the system refills the arrays and flips `needsUpdate`.
 * Invariants: emitted vertex count === maxLeaves*leafBands*6 +
 * maxStems*stemBands*6 + maxStems*headQuads*6 === 3 * trisPerPlant, asserted
 * here because the shader's part decode depends on it. `position` is a dummy
 * buffer: the vertex shader never reads it (the mesh is not frustum-culled).
 * How to change safely: change the config, this builder, and the shader
 * together; the tris assertion catches a config drift. */
import * as THREE from 'three';
import type { FORBS_V1 } from '../../config/forbs';

type ForbGeometry = (typeof FORBS_V1)['geometry'];

/** The template geometry and its live instance buffers. */
export interface ForbTemplate {
  bgeo: THREE.InstancedBufferGeometry;
  /** instance world x,z (2 floats) */
  iXZ: Float32Array;
  /** seat height, yaw, leafN, stemN (4) */
  iBase: Float32Array;
  /** leafLen, stemH, headD, jit (4) */
  iSize: Float32Array;
  /** ground normal x,z (2) */
  iNrm: Float32Array;
  /** packed species + per-plant seed (1) */
  iSeed: Float32Array;
}

/** Emit the MAX-form vertex lists: aPart/aIdx/aT/aSide for every strip quad
 * of every part slot (leaves, stems, head quads). */
function emitTemplateParts(geo: ForbGeometry): {
  aPart: Float32Array;
  aIdx: Float32Array;
  aT: Float32Array;
  aSide: Float32Array;
  total: number;
} {
  const leafVerts = geo.maxLeaves * geo.leafBands * 6;
  const stemVerts = geo.maxStems * geo.stemBands * 6;
  const headVerts = geo.maxStems * geo.headQuads * 6;
  const total = leafVerts + stemVerts + headVerts;
  const aPart = new Float32Array(total);
  const aIdx = new Float32Array(total);
  const aT = new Float32Array(total);
  const aSide = new Float32Array(total);
  let v = 0;
  /** Emit one strip quad: (t0,-)(t0,+)(t1,+) / (t0,-)(t1,+)(t1,-). */
  const quad = (part: number, idx: number, t0: number, t1: number): void => {
    const vs: [number, number][] = [
      [t0, -1], [t0, 1], [t1, 1],
      [t0, -1], [t1, 1], [t1, -1]
    ];
    for (const [t, s] of vs) {
      aPart[v] = part;
      aIdx[v] = idx;
      aT[v] = t;
      aSide[v] = s;
      v++;
    }
  };
  for (let k = 0; k < geo.maxLeaves; k++) {
    for (let b = 0; b < geo.leafBands; b++) quad(0, k, b / geo.leafBands, (b + 1) / geo.leafBands);
  }
  for (let k = 0; k < geo.maxStems; k++) {
    for (let b = 0; b < geo.stemBands; b++) quad(1, k, b / geo.stemBands, (b + 1) / geo.stemBands);
  }
  for (let k = 0; k < geo.maxStems; k++) {
    for (let q = 0; q < geo.headQuads; q++) {
      // aIdx PACKS (stem, column): k * headQuads + q - the shader needs both
      // (which stem line to weld to, which azimuth sector). aSide selects the
      // quad's azimuth edge (the shader maps -1/+1 to the sector edges), aT
      // its elevation edge.
      const vs: [number, number][] = [
        [0, -1], [0, 1], [1, 1],
        [0, -1], [1, 1], [1, -1]
      ];
      for (const [t, s] of vs) {
        aPart[v] = 2;
        aIdx[v] = k * geo.headQuads + q;
        aT[v] = t;
        aSide[v] = s;
        v++;
      }
    }
  }
  if (v !== total) throw new Error(`forb template ${v} != ${total}`);
  return { aPart, aIdx, aT, aSide, total };
}

/** Build the template and allocate the instance buffers for `maxInstances`. */
export function createForbTemplate(geo: ForbGeometry, maxInstances: number): ForbTemplate {
  const { aPart, aIdx, aT, aSide, total } = emitTemplateParts(geo);
  const tris = total / 3;
  if (tris !== geo.trisPerPlant) {
    throw new Error(`forb template ${tris} tris != config ${geo.trisPerPlant}`);
  }
  // `position` is a dummy: the vertex shader builds p from (part, t, side)
  // and never reads position. Bounds are irrelevant because the mesh is not
  // frustum-culled (the window always contains the camera, near-lattice
  // precedent).
  const pos = new Float32Array(total * 3);
  const bgeo = new THREE.InstancedBufferGeometry();
  bgeo.name = 'forb_plant';
  bgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  bgeo.setAttribute('aPart', new THREE.BufferAttribute(aPart, 1));
  bgeo.setAttribute('aIdx', new THREE.BufferAttribute(aIdx, 1));
  bgeo.setAttribute('aT', new THREE.BufferAttribute(aT, 1));
  bgeo.setAttribute('aSide', new THREE.BufferAttribute(aSide, 1));

  const iXZ = new Float32Array(maxInstances * 2);
  const iBase = new Float32Array(maxInstances * 4);
  const iSize = new Float32Array(maxInstances * 4);
  const iNrm = new Float32Array(maxInstances * 2);
  const iSeed = new Float32Array(maxInstances);
  const attrs: [THREE.InstancedBufferAttribute, ...THREE.InstancedBufferAttribute[]] = [
    new THREE.InstancedBufferAttribute(iXZ, 2),
    new THREE.InstancedBufferAttribute(iBase, 4),
    new THREE.InstancedBufferAttribute(iSize, 4),
    new THREE.InstancedBufferAttribute(iNrm, 2),
    new THREE.InstancedBufferAttribute(iSeed, 1)
  ];
  const names = ['aXZ', 'aBase', 'aSize', 'aNrm', 'aSeed'];
  attrs.forEach((a, i) => {
    // Static usage on purpose: three's WebGPU Attributes.update re-uploads any
    // DynamicDrawUsage buffer every render(); touchForbInstances() bumps needsUpdate.
    bgeo.setAttribute(names[i]!, a);
  });
  bgeo.instanceCount = 0;
  return { bgeo, iXZ, iBase, iSize, iNrm, iSeed };
}

/** Flag every instance attribute dirty after the system refilled the arrays. */
export function touchForbInstances(bgeo: THREE.InstancedBufferGeometry): void {
  for (const name of ['aXZ', 'aBase', 'aSize', 'aNrm', 'aSeed']) {
    bgeo.getAttribute(name).needsUpdate = true;
  }
}
