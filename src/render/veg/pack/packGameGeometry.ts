/* packGameGeometry.ts — R1: the pack's source object rebuilt with the FULL game material
 * attributes, so `?packview` can render it with the SAME treeMat/leafMat the live `?oak=sotm` oak
 * uses at L0. The old attempt failed on three counts (planner R1 REVIEW 15:35): aMacro=0 made
 * heroBarkMacro zero the bark (black trunk), PACK_WOOD was the LOW LOD (belongs to L1/R3), and
 * pinning the shape bands forced a different leaf tier. All three are fixed here / in packGameReview.
 *
 * Wood now mirrors the LIVE build exactly: full OAK_SC_TUBES_V1, the live tree's own aBark colour,
 * OAK_BARK_SC_V1 macro, OAK_LAB_FLARE, swells on. Leaves are buildLeafTier's LEAF_INSTANCED form.
 *
 * Inputs: TreeData, leaf row, live bark colour. Outputs: two game-material geometries + counts.
 * Invariants: deterministic; aPart=1 on leaves; no scene/clock touched.
 * How to change safely: keep the buildSCTubes argument order identical to lab/tree/scLines.ts. */
import * as THREE from 'three';
import type { TreeData } from '../../shared/buildData';
import type { OakLeaf3d } from '../../../config/oakLab';
import { OAK_SC_V1, OAK_SC_TUBES_V1 } from '../../../config/oakSC';
import { OAK_BARK_SC_V1 } from '../../../config/oakBark';
import { OAK_LAB_FLARE } from '../../../config/oakLab';
import { buildSCTubes } from '../scTubes';
import { buildLeafTier } from '../oakLeafInstanced';
import { unpackLeaves } from '../../shared/buildData';

export interface PackGameGeom {
  /** indexed bark, full hero attribute set (position/normal/uv/aPart/aHeight/aBark/aDepth/aRank/aLeafC/aMacro/vnode) */
  wood: THREE.BufferGeometry;
  /** the three instanced leaf tiers (aRank -1/-2/-3), so the live distance bands select the
   *  same tier at every camera distance instead of a pinned one */
  leaves: THREE.BufferGeometry[];
  radius: number;
  leafCount: number;
  woodVerts: number;
}

/** Rebuild the pack's wood + leaves from an already-grown tree (no second grow). */
export function oakPackGameGeometry(data: TreeData, leaf: OakLeaf3d, bark: THREE.Color): PackGameGeom {
  const o = { ...OAK_SC_V1, trunkRadiusM: data.o.trunkRadiusM, heightM: data.o.heightM };
  // L0 = full rings; the live aBark colour, SC bark macro, flare and swell (scLines.ts:206-238).
  const wood = buildSCTubes(data.sc, OAK_SC_TUBES_V1, o, bark, undefined,
    OAK_BARK_SC_V1, OAK_LAB_FLARE, true).geo;
  const items = unpackLeaves(data.leaves);
  // All three tiers over the same leaves: t3KeepF (tree.vert) then selects the right one by
  // distance, exactly as the live tree's three chunk meshes do. Only the volume-culling uniforms
  // are pinned (openLeafLod); shape/tier bands stay live (planner R1 REVIEW 15:35 cause 3).
  const leaves = [0, 1, 2].map((t) => buildLeafTier(items, leaf, t, 0, undefined, data.wind.nodeAxis));
  wood.computeBoundingBox();
  const bb = wood.boundingBox!.clone();
  for (const it of items) bb.expandByPoint(new THREE.Vector3(it.p[0]!, it.p[1]!, it.p[2]!));
  const size = bb.getSize(new THREE.Vector3());
  return {
    wood, leaves, radius: Math.max(size.y, size.x, size.z) * 0.5,
    leafCount: items.length, woodVerts: wood.getAttribute('position').count
  };
}
