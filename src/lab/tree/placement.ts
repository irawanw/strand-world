/* placement.ts - share the hero tree's instanced placement record between the SC bark mesh
 * (scLines.ts) and the small macro-leaf mesh (sotmLeaves.ts). Both are drawn with the same
 * hero program, so a mesh WITHOUT this record renders as a flat pancake at scale 0.
 * How to change safely: keep the same attribute list as heroSystem.instanceGeo; the two
 * meshes must borrow the SAME InterleavedBuffer, not copy it. */
import * as THREE from 'three';

/** The record the hero program reads to place, scale and lean a tree. */
export const PLACEMENT = ['aXZ', 'aCuts', 'aRotTilt', 'aParams', 'aBirth'] as const;

function base(geo: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
  const out = new THREE.InstancedBufferGeometry();
  for (const name of Object.keys(geo.attributes)) out.setAttribute(name, geo.getAttribute(name));
  const idx = geo.getIndex();
  if (idx) out.setIndex(idx);
  out.boundingSphere = geo.boundingSphere;
  out.boundingBox = geo.boundingBox;
  return out;
}

export function withPlacement(geo: THREE.BufferGeometry, from: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = base(geo);
  for (const name of PLACEMENT) {
    const src = from.getAttribute(name) as THREE.InterleavedBufferAttribute | undefined;
    if (!src) continue;
    out.setAttribute(name, new THREE.InterleavedBufferAttribute(src.data, src.itemSize, src.offset, src.normalized));
  }
  out.instanceCount = (from as THREE.InstancedBufferGeometry).instanceCount ?? 1;
  return out;
}

/** OAK3-5f item 3: the instanced-leaf draw needs `count` instances, each with the SAME
 * placement as the one hero tree. Borrowing the tree's InterleavedBufferAttribute (1 element)
 * makes instances 1..count read out of bounds -> aParams.x (scale) = 0 -> every leaf collapses
 * to a point. Expand the single record into a plain per-instance attribute of `count` copies. */
export function withPlacementRepeated(geo: THREE.BufferGeometry, from: THREE.BufferGeometry, count: number): THREE.BufferGeometry {
  const out = base(geo);
  for (const name of PLACEMENT) {
    const src = from.getAttribute(name) as THREE.InterleavedBufferAttribute | THREE.BufferAttribute | undefined;
    if (!src) continue;
    const size = src.itemSize;
    const one = new Float32Array(size);
    for (let c = 0; c < size; c++) one[c] = src.getComponent(0, c) ?? 0;
    const data = new Float32Array(count * size);
    for (let i = 0; i < count; i++) data.set(one, i * size);
    out.setAttribute(name, new THREE.InstancedBufferAttribute(data, size));
  }
  out.instanceCount = count;
  return out;
}
