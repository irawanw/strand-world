/* forestCrown.ts - bake a whole oak crown from the hero's per-leaf instances.
 * Purpose: the hero draws leaves as one instanced template; a tree-instance cannot nest
 * another instancing level, so the stand needs one crown baked into vertex data. This
 * module owns that bridge and the per-part instanced meshes the stand draws.
 * Inputs: the hero's bark geometry (attribute template), leaf anchors, the leaf row and
 * the stand's placement records + material. Outputs: one bark mesh and one crown mesh.
 * Invariants: leaf vertices use the hero's own tier-2 stamp, so a stand leaf is the same
 * shape and basis as the hero's; only the instance nesting differs. Call on WebGPU after
 * every geometry build so packVertexBuffers can see all parts.
 * How to change safely: change the leaf stamp in veg/oakLeaf.ts, never copy it here. */
import * as THREE from 'three';
import type { OakLeaf3d } from '../../config/oakLab';
import type { LeafInstance } from '../veg/tree/leaves';
import { appendOakLeavesFromInstances } from '../veg/oakLeaf';

/** Bake every `stride`-th anchor into one all-leaves geometry with the hero's attributes. */
export function bakeCrownGeometry(
  host: THREE.BufferGeometry, items: readonly LeafInstance[], o: OakLeaf3d, stride: number
): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const [name, raw] of Object.entries(host.attributes)) {
    const a = raw as THREE.BufferAttribute;
    if (!a.isBufferAttribute) continue;
    const one = new Float32Array(a.itemSize);
    one.set((a.array as Float32Array).subarray(0, a.itemSize));
    g.setAttribute(name, new THREE.BufferAttribute(one, a.itemSize));
  }
  appendOakLeavesFromInstances(g, items.filter((_, i) => i % stride === 0), o, [2]);
  return g;
}

/** One instanced mesh per part: bark, plus one baked crown on the same trees. */
export function buildForestParts(
  src: THREE.BufferGeometry, mat: THREE.Material, data: Float32Array,
  instanceGeo: (src: THREE.BufferGeometry, extras: readonly string[], data: Float32Array, name: string) => THREE.InstancedBufferGeometry,
  items: readonly LeafInstance[], blade: OakLeaf3d
): THREE.Mesh[] {
  return [src, bakeCrownGeometry(src, items, blade, 4)]
    .filter((geo) => geo.getAttribute('position').count > 1)
    .map((geo, i) => {
      const mesh = new THREE.Mesh(instanceGeo(geo,
        ['aPart', 'aHeight', 'aBark', 'aDepth', 'aRank', 'aLeafC'], data, i === 0 ? 'oak_forest_bark' : 'oak_forest_crown'), mat);
      mesh.frustumCulled = false;
      return mesh;
    });
}
