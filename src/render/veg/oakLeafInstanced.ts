/* oakLeafInstanced.ts - OAK3-5f item 3: ONE leaf template per tier drawn as an
 * InstancedBufferGeometry. The 5d shape needs 96 outline samples to keep its crests round;
 * stamping that per leaf costs 10 s and 3 GB. Here the template is built ONCE and each leaf
 * contributes ~20 floats (position + a 3x3 basis + shade), so high-resolution leaves are free.
 *
 * Inputs: the leaf anchors from placeLeaves, the row and a tier id. The placement record is
 * added by withPlacement; aHeight/aBark are uniforms of the leaf program (attribute slots).
 * Outputs: an InstancedBufferGeometry consumed by the LEAF_INSTANCED hero material.
 * Invariants: the per-leaf basis is IDENTICAL to stampLeaf's (oakLeaf.ts), so the instanced
 * plate is pixel-identical to the merged one. No three.js scene/clock in the data stage beyond
 * the buffer construction. How to change safely: keep the basis in step with stampLeaf. */
import * as THREE from 'three';
import type { OakLeaf3d } from '../../config/oakLab';
import type { LeafInstance } from './tree/leaves';
import { hash12, leafTemplate, tierRow } from './oakLeaf';
import leafInstanceChunk from '../../shaders/lib/leafInstance.glsl?raw';

/** OAK3-N2: the instance transform shared by the colour program and the shadow depth pass. */
export const LEAF_INSTANCE_VERT = leafInstanceChunk;

/** Build one tier's instanced geometry. `aLeafC`/`aDepth` are per-instance (the leaf's own
 * centre and growth shade); everything else in the template is constant across leaves. */
export function buildLeafTier(items: readonly LeafInstance[], o: OakLeaf3d, tier: number, normalBend = 0,
  levels?: Int32Array | readonly number[], nodeAxis?: Int32Array): THREE.BufferGeometry {
  const tmpl = leafTemplate(tierRow(o, tier));
  const count = tmpl.pos.length / 3;
  const g = new THREE.InstancedBufferGeometry();
  const attr = (name: string, data: number[], item: number): void => {
    g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(data), item));
  };
  attr('position', tmpl.pos, 3);
  attr('normal', tmpl.nrm, 3);
  attr('uv', tmpl.uv, 2);
  const part = new Float32Array(count).fill(o.part);
  const rank = new Float32Array(count).fill(o.rankFlag - tier);
  attr('aPart', Array.from(part), 1);
  attr('aRank', Array.from(rank), 1);

  /* Six instance slots (iPos, iQuat, iData, iClump, iRank, iLevel): the GPU allows 16 and the
   * hero program spends the other 10 on position/normal/uv/aPart/aRank + the 5 placement ones.
   * iPos = the EXACT petiole tip (the template's y=0 base), iQuat = the (u,axis,face)
   * basis attachLeaf computed, iData = (size, light, fall rank, turn rank). GLSL rebuilds
   * the basis from the quaternion. OAK3-N10: no card-era spray is allowed here. */
  const iPos = new Float32Array(items.length * 3);
  const iQuat = new Float32Array(items.length * 4);
  const iData = new Float32Array(items.length * 4);
  // OAK3-5f2 H2: the clump centre + normal-bend weight, one vec4 per leaf.
  const iClump = new Float32Array(items.length * 4);
  // OAK3-N14: one stable density rank per leaf; the shared leaf shader culls rank >= uDensity.
  // L7a fix B: density and birth ride in ONE vec2 attribute (iRank) to keep the removal level
  // out of iData.w - the hero leaf program already used all 16 WebGL attribute slots.
  const iRank = new Float32Array(items.length * 2);
  // OAK3-LOD L7a: the removal level L_i (0 = removed first). 0 keeps every leaf drawn, which is
  // what the shadow caster and the macro close-up want.
  const iLevel = new Float32Array(levels ? levels.length : items.length);
  const put = (a: Float32Array, i: number, v: readonly number[]): void => {
    a[i * 3] = v[0]!; a[i * 3 + 1] = v[1]!; a[i * 3 + 2] = v[2]!;
  };
  const q = new THREE.Quaternion();
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    /* OAK3-N10: anchored leaves keep the petiole base and the frame attachLeaf measured.
     * The old card spray (heading +/-1.3 rad, roll +/-1.1 rad, spread ~13 cm) was a
     * repair-on-repair pass that undid every N3 anchor: it swung the blade back across
     * its twig and moved it off the petiole. Natural variation now lives in attachLeaf's
     * headingJitterDeg/rollJitterDeg row values, applied about the petiole base. Only the
     * size jitter survives here (a pure scale about that same base). */
    const h3 = hash12(it.p[1] * 17.3 + it.p[2], it.p[0] * 9.1 - it.p[2] * 3.3);
    const size = (it.size ?? o.leafM * o.size) * (1 + o.sizeJitter * (h3 - 0.5) * 2);
    put(iPos, i, it.p); // EXACT blade base: the template has its midrib foot at y=0
    m4.makeBasis(
      new THREE.Vector3(it.u[0], it.u[1], it.u[2]),
      new THREE.Vector3(it.axis[0], it.axis[1], it.axis[2]),
      new THREE.Vector3(it.face[0], it.face[1], it.face[2]),
    );
    q.setFromRotationMatrix(m4);
    iQuat.set([q.x, q.y, q.z, q.w], i * 4);
    iData.set([size, it.light, it.rank, it.turnRank], i * 4); // z/w = season ranks
    iRank[i * 2] = it.densityRank ?? 0;
    iRank[i * 2 + 1] = it.birth ?? 1;
    // OAK4-C: pack the wind axis into the high bits of iLevel (16 slots are all taken).
    // level = mod(iLevel, 64), axis = floor(iLevel / 64); decode in tree.vert.glsl.
    const axis = nodeAxis ? (nodeAxis[(it.metamer + 1)] ?? 0) : 0;
    iLevel[i] = (levels ? (levels[i] ?? 0) : 0) + 64 * Math.max(0, axis);
    iClump.set([it.clump[0], it.clump[1], it.clump[2], normalBend], i * 4);
  }
  const inst = (name: string, a: Float32Array, item: number): void => {
    g.setAttribute(name, new THREE.InstancedBufferAttribute(a, item));
  };
  inst('iPos', iPos, 3); inst('iQuat', iQuat, 4); inst('iData', iData, 4); inst('iClump', iClump, 4);
  inst('iRank', iRank, 2); // OAK3-N14/14b: live density cull + fill-year reveal, no rebuild
  inst('iLevel', iLevel, 1); // OAK3-LOD L7a: removal level (its own slot, see leafInstance.glsl)
  g.instanceCount = items.length;
  return g;
}
