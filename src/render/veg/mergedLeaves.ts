/* mergedLeaves.ts - Step E3: bake a tree's leaves into ONE plain geometry so a whole tree can
 *   be drawn with a single per-tree instance instead of one GPU instance per leaf (plan §2.3).
 * Purpose: the instanced path's template and basis are reused verbatim, so the baked plate is
 *   pixel-identical to the instanced one; only the storage changes (vertices, not instances).
 * Inputs: placed leaves + the leaf row + a tier. Output: a BufferGeometry with plain attributes.
 * Invariants: deterministic; aPart=1; aLeafC is each leaf's own centre (the shader's AO input).
 * How to change safely: keep the basis in lockstep with oakLeafInstanced.buildLeafTier. */
import * as THREE from 'three';
import type { OakLeaf3d } from '../../config/oakLab';
import type { LeafInstance } from './tree/leaves';
import { hash12, leafTemplate, tierRow } from './oakLeaf';

/** Bake `items` into one non-indexed leaf geometry. The attribute set matches the forest mesh's
 *  `instanceGeo` extras, so the same material can draw it. */
export function bakeMergedLeaves(items: readonly LeafInstance[], o: OakLeaf3d, tier: number,
  samplesOverride?: number): THREE.BufferGeometry {
  // HQ3: the same rounded outline (tier 1, lobes 0) with fewer outline samples where
  // the pixel rule says a leaf is sub-pixel. Only the sample count changes; size, uv,
  // fold, curl and the per-leaf basis are identical, so the silhouette is unchanged
  // at that distance. No override = the tier's own sample count (every shipped path).
  const row = tierRow(o, tier);
  const tmpl = leafTemplate(samplesOverride === undefined ? row : { ...row, samples: samplesOverride });
  const per = tmpl.pos.length / 3;
  const n = items.length * per;
  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  const aPart = new Float32Array(n).fill(o.part);
  const aRank = new Float32Array(n).fill(o.rankFlag - tier);
  const aLeafC = new Float32Array(n * 3), aDepth = new Float32Array(n);
  const aHeight = new Float32Array(n), aBark = new Float32Array(n);
  const u = new THREE.Vector3(), axis = new THREE.Vector3(), face = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  let w = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    const h3 = hash12(it.p[1] * 17.3 + it.p[2], it.p[0] * 9.1 - it.p[2] * 3.3);
    const size = (it.size ?? o.leafM * o.size) * (1 + o.sizeJitter * (h3 - 0.5) * 2);
    u.set(it.u[0]!, it.u[1]!, it.u[2]!);
    axis.set(it.axis[0]!, it.axis[1]!, it.axis[2]!);
    face.set(it.face[0]!, it.face[1]!, it.face[2]!);
    basis.makeBasis(u, axis, face);
    for (let k = 0; k < per; k++, w++) {
      const lx = tmpl.pos[k * 3]! * size, ly = tmpl.pos[k * 3 + 1]! * size, lz = tmpl.pos[k * 3 + 2]! * size;
      const px = it.p[0]! + lx * u.x + ly * axis.x + lz * face.x;
      const py = it.p[1]! + lx * u.y + ly * axis.y + lz * face.y;
      const pz = it.p[2]! + lx * u.z + ly * axis.z + lz * face.z;
      pos[w * 3] = px; pos[w * 3 + 1] = py; pos[w * 3 + 2] = pz;
      const tx = tmpl.nrm[k * 3]!, ty = tmpl.nrm[k * 3 + 1]!, tz = tmpl.nrm[k * 3 + 2]!;
      nrm[w * 3] = tx * u.x + ty * axis.x + tz * face.x;
      nrm[w * 3 + 1] = tx * u.y + ty * axis.y + tz * face.y;
      nrm[w * 3 + 2] = tx * u.z + ty * axis.z + tz * face.z;
      uv[w * 2] = tmpl.uv[k * 2]!; uv[w * 2 + 1] = tmpl.uv[k * 2 + 1]!;
      aLeafC[w * 3] = it.p[0]!; aLeafC[w * 3 + 1] = it.p[1]!; aLeafC[w * 3 + 2] = it.p[2]!;
      aDepth[w] = 1 - (it.light ?? 1);
      aHeight[w] = Math.max(0, py);
      aBark[w] = 0;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aPart', new THREE.BufferAttribute(aPart, 1));
  g.setAttribute('aRank', new THREE.BufferAttribute(aRank, 1));
  g.setAttribute('aLeafC', new THREE.BufferAttribute(aLeafC, 3));
  g.setAttribute('aDepth', new THREE.BufferAttribute(aDepth, 1));
  g.setAttribute('aHeight', new THREE.BufferAttribute(aHeight, 1));
  g.setAttribute('aBark', new THREE.BufferAttribute(aBark, 1));
  g.userData.tris = n / 3;
  return g;
}
