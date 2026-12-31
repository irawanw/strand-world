/* packGameReview.ts — R1 (planner redirect 15:10): build the pack's source object with the FULL
 * game-material attribute contract, at the live hero tree's placement.
 *
 * The hero program places a tree from INSTANCE attributes (aXZ/aCuts/aRotTilt/aParams/aBirth);
 * a raw buildSCTubes/buildLeafTier geometry lacks them and collapses at the world origin with
 * aParams.x=0. This module stamps the same placement the live `?oak=sotm` tree uses, so the pack
 * and live mesh are drawn by the SAME material with the SAME uniforms — a valid blind A/B.
 *
 * Inputs: grown TreeData, leaf row, hero placement (x/z/cuts/sink), seed + DEM. Outputs: two meshes
 * plus the T5 attribute audit. Invariants: deterministic; no renderer/clock touched.
 * How to change safely: the extras list must match heroSystem.instanceGeo's live call. */
import * as THREE from 'three';
import type { TreeData } from '../../render/shared/buildData';
import type { DemMap } from '../../world/dem/demMap';
import { oakPackGameGeometry } from '../../render/veg/pack/packGameGeometry';
import { writeProp, instanceGeo, I } from '../../render/scatter/heroSystem';
import { withPlacementRepeated } from '../tree/placement';
import { createHeightField } from '../../world/height/createField';

const EXTRAS = ['aPart', 'aHeight', 'aBark', 'aDepth', 'aRank', 'aLeafC', 'aMacro', 'vnode'];

export interface PackReviewInput {
  grown: TreeData;
  leaf: import('../../config/oakLab').OakLeaf3d;
  x: number; z: number; sink: number;
  seed: number; dem: DemMap | null;
  treeMat: THREE.ShaderMaterial; leafMat: THREE.ShaderMaterial;
  /** the live tree's own aBark colour, read off its wood geometry */
  bark: THREE.Color;
  liveLeafGeo?: THREE.BufferGeometry | undefined;
}

export interface PackReviewMeshes {
  wood: THREE.Mesh; leaves: THREE.Mesh[];
  woodGeo: THREE.InstancedBufferGeometry; leafGeos: THREE.BufferGeometry[];
  leafCount: number; woodVerts: number;
  missWood: string[]; missLeaf: string[];
  dispose(): void;
}

/** Keep every pack leaf drawn: pin ONLY the volume-culling uniforms. Shape/tier bands stay at
 *  the live distance-driven values (planner R1 REVIEW 15:35 cause 3) so the 10 m leaf shape matches. */
export function openLeafLod(mat: THREE.ShaderMaterial): void {
  const u = mat.uniforms;
  u.uVolLambda!.value = 0;
  (u.uVolBand!.value as THREE.Vector2).set(0, 1);
  u.uVolKept!.value = 1;
}

/** Build the pack wood + leaves with identical placement/material attributes to the live tree. */
export function buildPackReviewMeshes(o: PackReviewInput, liveWoodGeo?: THREE.BufferGeometry): PackReviewMeshes {
  const pg = oakPackGameGeometry(o.grown, o.leaf, o.bark);
  // WIND_POSE: the wood carries vnode in aRank, exactly like the live wood (T1/T2).
  const vn = pg.wood.getAttribute('vnode') as THREE.BufferAttribute | undefined;
  const ar = pg.wood.getAttribute('aRank') as THREE.BufferAttribute | undefined;
  if (vn && ar) {
    const va = vn.array as Int32Array, aa = ar.array as Float32Array;
    for (let i = 0; i < va.length; i++) aa[i] = va[i]!;
    ar.needsUpdate = true;
  }
  const cuts = new Float32Array(3);
  createHeightField(o.seed, o.dem).cutsAt(o.x, o.z, cuts, 0);
  const inst = new Float32Array(I.STRIDE);
  writeProp(inst, 0, o.x, o.z, cuts, o.sink, 0, 1);
  const woodGeo = instanceGeo(pg.wood, EXTRAS, inst, 'pack_wood');
  const leafGeos = pg.leaves.map((tier) => withPlacementRepeated(tier, woodGeo, pg.leafCount));
  const wood = new THREE.Mesh(woodGeo, o.treeMat);
  const leaves = leafGeos.map((geo) => new THREE.Mesh(geo, o.leafMat));
  for (const m of [wood, ...leaves]) m.frustumCulled = false; // placement lives in the instance attrs
  const miss = (live: THREE.BufferGeometry, pk: THREE.BufferGeometry): string[] =>
    Object.keys(live.attributes).filter((k) => !pk.attributes[k]);
  const missWood = liveWoodGeo ? miss(liveWoodGeo, woodGeo) : ['no live mesh'];
  const missLeaf = o.liveLeafGeo ? miss(o.liveLeafGeo, leafGeos[0]!) : ['no live leaf'];
  console.info(`[packreview] pack ${pg.leafCount} leaves / ${pg.woodVerts} wood verts; ` +
    `T5 missing attrs wood=[${missWood}] leaf=[${missLeaf}] (0 expected); materials shared with live`);
  return {
    wood, leaves, woodGeo, leafGeos, leafCount: pg.leafCount,
    woodVerts: pg.woodVerts, missWood, missLeaf,
    dispose: () => { pg.wood.dispose(); for (const t of pg.leaves) t.dispose(); }
  };
}
