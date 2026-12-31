/* nearHeadGeometry.ts - the UNIT template for the real-geometry daisy head
 * (docs/G12_FLOWERS.md 4, docs/G12_REFERENCE_PASS.md "Daisy anatomy target"): a
 * raised superelliptical half dome of bullets, ringed by ONE ring of pitched ray
 * florets, edged by a ring of real rim bullets and closed underneath by a
 * collar and a calyx cup - 908 triangles with the shipped numbers.
 * Purpose: the vertex shader (shaders/forbHead.vert.glsl) places this shape on
 *   a live forb instance, so the CPU only has to supply the parametric template
 *   and the per-instance seat. One instanced draw covers every near head.
 * Inputs: NEAR_HEAD_V1 (grid sizes and proportions; the shader reads the SAME
 *   numbers as uniforms and rebuilds these positions per instance).
 * Outputs: `NearHeadTemplate` - an InstancedBufferGeometry (index + per-vertex
 *   aLayer/aPetal/aT/aAzim/aSide) plus the live instance arrays.
 * Coordinate convention: the head's OWN frame, in head-RADIUS units - the disc
 *   plane is XY (X = azimuth 0, Y = +90 deg), +Z is the disc's face normal, the
 *   origin is the disc centre. The vertex shader maps it with
 *   headFrame()/makeStem() (shaders/forb/headFrame.glsl), which is what keeps
 *   the mesh welded to the stem the card sat on.
 *   `position` carries the UNJITTERED unit shape: the shader never reads it
 *   (per-petal variation is per-instance, so it rebuilds the shape from
 *   aT/aAzim/aSide and the config fractions), but baking it here lets the unit
 *   test assert the rim/pole/droop invariants in the same numbers the shader
 *   will produce.
 * Invariants: domeSides >= 3, domeRings >= 2, petalSegments >= 2,
 *   petalRootFrac < domeRadiusFrac with the root plane BELOW the dome's own
 *   surface at that radius (the rays start hidden by the disc and pierce its
 *   rim, which is what closes the annulus between disc and crown); the azimuth
 *   wraps with NO duplicated seam column, so the floret pattern must use an
 *   integer period around the head (uDome.z).
 *   Index type Uint16: the template is a few hundred vertices.
 * How to change safely: counts here, the vertex shader's rebuild and
 *   nearHeadGeometry.test.ts's tris formula move together. */
import * as THREE from 'three';
import { NEAR_HEAD_V1 } from '../../config/forbNearHead';
import type { NearHeadConfig } from '../../config/forbNearHeadTypes';
import { createNearHeadInstanceBlock, type NearHeadDraw } from './nearHeadInstances';
import { buildNearHeadUnit, nearHeadCounts, petalBend, petalWidthProfile } from './nearHeadUnit';

export { nearHeadCounts, petalBend, petalWidthProfile };

/** Build the template and allocate the instance buffers for `maxInstances`. */
export function createNearHeadTemplate(
  c: NearHeadConfig = NEAR_HEAD_V1,
  maxInstances: number = c.maxInstances
): NearHeadDraw & { trisPerHead: number } {
  const b = buildNearHeadUnit(c);
  const tris = b.idx.length / 3;
  const bgeo = new THREE.InstancedBufferGeometry();
  bgeo.name = 'forb_head_near';
  // `position` is the unjittered unit shape (see the header); the vertex shader
  // does not read it and the mesh is never frustum-culled.
  bgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(b.pos), 3));
  bgeo.setAttribute('aLayer', new THREE.BufferAttribute(new Float32Array(b.layer), 1));
  bgeo.setAttribute('aPetal', new THREE.BufferAttribute(new Float32Array(b.petal), 1));
  bgeo.setAttribute('aT', new THREE.BufferAttribute(new Float32Array(b.t), 1));
  bgeo.setAttribute('aAzim', new THREE.BufferAttribute(new Float32Array(b.azim), 1));
  bgeo.setAttribute('aSide', new THREE.BufferAttribute(new Float32Array(b.side), 1));
  bgeo.setIndex(new THREE.BufferAttribute(new Uint16Array(b.idx), 1));

  return { ...createNearHeadInstanceBlock(bgeo, maxInstances), trisPerHead: tris };
}
