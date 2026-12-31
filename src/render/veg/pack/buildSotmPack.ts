/* buildSotmPack.ts - HAB H1d: the hemi-oct atlas SOURCE for the SOTM stand oak.
 * Purpose: the shipped oak-3 atlas was baked from oakAtlasSource (flat far quads, tuned
 *   linear leaf colour). H1c proved that object is a DIFFERENT tree from the ?oak=sotm stand
 *   tree: 1.4-2x taller and still visible at 130 m. This source builds the SAME L0 object the
 *   stand draws - buildSCTubes from the live profile's skeleton + EVERY leaf as tier-0 lobed
 *   3D geometry, with the hero leaf texture/colour - then hands it to the EXISTING
 *   bakePackAtlas/bakePack pipeline. No new baker, no new atlas layout.
 * Inputs: seed, heightM (defaults: the live SOTM profile = defaultProfile() 1 / 12 m).
 * Outputs: { geometry, radius, leafTex, leafColor, barkColor, bounds, heightM }.
 * Invariants: geometry has position/normal/uv/aPart, non-indexed, tree-local metres; bounds
 *   are the same L0 AABB the impostor's proxy box and bake pivot use; deterministic.
 * How to change safely: keep the wood/leaf tiers in step with scLines.stageOakSC and
 *   forestLod.STAND_RECIPES[0]; any layout change needs a fresh bake + new genHash. */
import * as THREE from 'three';
import { buildTreeData, unpackLeaves } from '../../shared/buildData';
import { bakeMergedLeaves } from '../mergedLeaves';
import { buildSCTubes } from '../scTubes';
import { defaultProfile, speciesRow, type TreeProfile } from '../../../config/trees/profile';
import { phenologyAt } from '../../../config/trees/phenology';
import { OAK_SC_V1, OAK_SC_TUBES_V1 } from '../../../config/oakSC';
import { OAK_LAB_LEAF_TEX } from '../../../config/oakLab';
import { bakeOakLeafTexture } from '../oakLeafTexture';

export interface SotmSource {
  geometry: THREE.BufferGeometry;
  radius: number;
  leafTex: THREE.Texture;
  leafColor: THREE.Color;
  barkColor: THREE.Color;
  bounds: [number, number, number, number, number, number];
  heightM: number;
}

/** The stand's L0 tree as ONE bakeable non-indexed geometry (wood + every lobed leaf). */
export function sotmAtlasSource(seed = 1, heightM = 12, leafDensity = 1): SotmSource {
  const profile: TreeProfile = { ...defaultProfile(), seed, heightM, leafDensity };
  const data = buildTreeData(profile, profile.seed);
  const sp = speciesRow(profile);
  const ph = phenologyAt(sp.phenology, profile.doy);
  const o = { ...OAK_SC_V1, trunkRadiusM: data.o.trunkRadiusM, heightM: data.o.heightM };
  const bark = new THREE.Color(0.32, 0.26, 0.2);
  const wood = buildSCTubes(data.sc, OAK_SC_TUBES_V1, o, bark).geo;
  const items = unpackLeaves(data.leaves);
  const leaves = bakeMergedLeaves(items, sp.blade, 0); // L0: every leaf, hero's lobed tier

  wood.computeBoundingBox();
  const bb = wood.boundingBox!.clone();
  for (const it of items) bb.expandByPoint(new THREE.Vector3(it.p[0]!, it.p[1]!, it.p[2]!));
  const bounds: [number, number, number, number, number, number] =
    [bb.min.x, bb.min.y, bb.min.z, bb.max.x, bb.max.y, bb.max.z];

  // Expand the indexed wood exactly like oakAtlasSource - the bake must see real triangles.
  const wp = wood.getAttribute('position'), wn = wood.getAttribute('normal');
  const wu = wood.getAttribute('uv'), wPart = wood.getAttribute('aPart'), widx = wood.getIndex();
  const wcount = widx ? widx.count : wp.count;
  const lp = leaves.getAttribute('position'), ln = leaves.getAttribute('normal');
  const lu = leaves.getAttribute('uv'), lPart = leaves.getAttribute('aPart');
  const total = wcount + lp.count;
  const P = new Float32Array(total * 3), N = new Float32Array(total * 3);
  const U = new Float32Array(total * 2), PART = new Float32Array(total);
  for (let i = 0; i < wcount; i++) {
    const vi = widx ? widx.getX(i)! : i;
    P[i * 3] = wp.getX(vi); P[i * 3 + 1] = wp.getY(vi); P[i * 3 + 2] = wp.getZ(vi);
    N[i * 3] = wn.getX(vi); N[i * 3 + 1] = wn.getY(vi); N[i * 3 + 2] = wn.getZ(vi);
    U[i * 2] = wu.getX(vi); U[i * 2 + 1] = wu.getY(vi); PART[i] = wPart ? wPart.getX(vi) : 0;
  }
  for (let i = 0; i < lp.count; i++) {
    const k = wcount + i;
    P[k * 3] = lp.getX(i); P[k * 3 + 1] = lp.getY(i); P[k * 3 + 2] = lp.getZ(i);
    N[k * 3] = ln.getX(i); N[k * 3 + 1] = ln.getY(i); N[k * 3 + 2] = ln.getZ(i);
    U[k * 2] = lu.getX(i); U[k * 2 + 1] = lu.getY(i); PART[k] = lPart.getX(i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  geometry.setAttribute('aPart', new THREE.BufferAttribute(PART, 1));

  // Hero material: blade.color is sRGB, then the summer phenology green multiplies it.
  const leafColor = new THREE.Color().setRGB(sp.blade.color[0], sp.blade.color[1], sp.blade.color[2],
    THREE.SRGBColorSpace).multiply(new THREE.Color(ph.green[0], ph.green[1], ph.green[2]));
  return {
    geometry,
    radius: Math.max(data.o.heightM * 0.6, 4),
    leafTex: bakeOakLeafTexture(OAK_LAB_LEAF_TEX), leafColor, barkColor: bark,
    bounds, heightM: data.o.heightM
  };
}
