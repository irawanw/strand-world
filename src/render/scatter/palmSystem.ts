/* palmSystem.ts (V1c) - the coastal palms: the same cell stream as the trees, the
 * tree shaders, and a cheaper palm instead of an impostor.
 *
 * Inputs: the scene/camera/renderer, `Params` (the GUI edits SCATTER_V1 in place),
 *   the `Config` (seed, `?veg=test`), the DEM map if one was loaded.
 * Outputs: one instanced draw per (shape, LOD) - 2 x 2 - `Params.palm` stats and
 *   the `ready` promise the shot harness waits on.
 *
 * Layout: the instance record is the shared 13 floats (aXZ, aCuts, aRotTilt,
 *   aParams, aBirth) and the geometry carries aPart/aBark/aHeight/aDepth exactly like a
 *   tree, so `tree.vert.glsl`/`tree.frag.glsl` draw both kinds unchanged.
 *
 * Invariants:
 * - LOD1 uses `mats.meshFar`, not `mats.impostor`: this kind has no atlas, and the
 *   far bag is the one whose fade band ends at `drawM` (see treeMaterial.ts). A
 *   palm drawn with the NEAR bag past `lodM` would dissolve into nothing.
 * - The density rule is the shore rule (world/scatter/palms.ts): a palm grows in
 *   the sand band between `palmAltMinM` and `palmAltMaxM` above the sea, so it
 *   cannot march up the fjord slopes behind the beach.
 * - `mesh.frustumCulled = false`: the ring walk is the culler (the rock rule).
 * - The lean PLAN asks for ("toward the sea") is the instance tilt: scatter.ts
 *   tilts an instance downhill by `tiltMaxDeg`, and downhill on a shore is the sea.
 *
 * How to change safely: buckets are `variant * 2 + lod`, so a third LOD needs the
 *   wider field in cellStream first (the tree system's header says the same). */
import { SCATTER_V1 } from '../../config/scatter';
import { lodBuckets, stampedSelector } from './lodBuckets';
import { profileIdFor, type LodKindKey } from '../../lod/profiles';
import type { ModelSize } from '../../world/scatter/scatter';
import { createPalmScatter } from '../../world/scatter/palms';
import { PALM_SPECIES, loadPalmAssets } from './palmAssets';
import { createTreeMaterials, syncPalmLook, type TreeMaterialSet } from './treeMaterial';
import { REAL_V1 } from '../../config/realism';
import { ALL_CASCADES, FAR_CASCADES } from '../shadow/shadowCasters';
import { vegCastKilled } from './vegKindShadowCast';
import type { TreeAssets } from './treeAssets';
import type { FrameBudget } from '../../core/frameBudget';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import type { VegPool } from './vegRemote';
import { VegStreamSystem, type VegKindSpec } from './vegStreamSystem';
import type { SystemDeps } from '../../app/systemDeps';

/** Palms are generated from primitives: nothing to fetch, `load` resolves on
 * the next microtask. Every variant must be the palm species. */
function loadPalms(): Promise<TreeAssets> {
  return Promise.resolve().then(() => {
    const loaded = loadPalmAssets();
    if (loaded.variants.some((v) => v.species !== PALM_SPECIES)) {
      throw new Error(`a palm variant is not species '${PALM_SPECIES}'`);
    }
    return loaded;
  });
}

/** The shore palm kind: near mesh and far mesh (no atlas). Palms stay in the
 * sea's offscreen passes (the mirror test is "hills + palms"). */
function palmSpec(params: Params): VegKindSpec<TreeAssets, TreeMaterialSet> {
  const cfg = SCATTER_V1.palm;
  const spec: VegKindSpec<TreeAssets, TreeMaterialSet> = {
    name: 'palm',
    workerKind: 'palm',
    cfg,
    stats: params.palm,
    seaPassTier: 'opaque',
    enabled: () => SCATTER_V1.palmsEnabled,
    offReason: 'off (SCATTER_V1.palmsEnabled = false)',
    crossfadeM: () => cfg.fadeM, // both forms are meshes: a palm in the band is in both draws
    load: () => loadPalms(),
    materials: (a) => createTreeMaterials(a, SCATTER_V1.palmMarkAlbedo),
    sizes: (a) => a.variants.map((v): ModelSize => ({ heightM: v.heightM, acrossM: v.acrossM })),
    modelCount: (a) => a.variants.length,
    scatter: createPalmScatter,
    bucket(a, m, variant, lod) {
      const v = a.variants[variant]!;
      return {
        geometry: lod === 0 ? v.mesh : v.billboard,
        name: `${v.name}_${lod === 0 ? 'near' : 'far'}`,
        material: lod === 0 ? m.mesh[PALM_SPECIES] : m.meshFar[PALM_SPECIES],
        extra: ['aHeight', 'aPart', 'aBark', 'aDepth']
      };
    },
    // CP1.5 (planner 14:08): the coast's own casters. A palm is two lods of the SAME tree
    // program (`meshFar` is a full mesh, not a baked card - palms have no atlas), so both cut
    // on the leaf sprite with the bark gated off it, like a conifer. `_near` lives to
    // lodM = 80 m and casts into all three splits; `_far` runs to drawM = 2000 m and casts
    // into c1+c2 only, the same rule as a tree billboard: nothing that only exists 80 m out
    // belongs in the 10 m map. `?rk=PALM` is the attribution arm for both.
    shadowCaster: [
      { enabled: () => REAL_V1.shadow.casters.palm && !vegCastKilled('PALM'),
        nameSuffix: '_near', alphaTex: 'uLeaf', leafGated: true, cascades: ALL_CASCADES },
      { enabled: () => REAL_V1.shadow.casters.palm && !vegCastKilled('PALM'),
        nameSuffix: '_far', alphaTex: 'uLeaf', leafGated: true, cascades: FAR_CASCADES }
    ],
    onRebuild(m, camX, camZ, _fadeLo, _fadeHi, scale) {
      m.u.uCamXZ.value.set(camX, camZ);
      syncPalmLook(m.u);
      // near dissolves over [lodM, lodM+fadeM]; far edge = the stream's reach
      m.setFades(cfg.lodM, cfg.drawM * scale, cfg.fadeM);
    },
    report(a) {
      params.palm.variants = a.variants.length;
      params.palm.tris = a.trisMesh; // buildPalm's count already includes the mark quad
      const shape = a.variants.map((v) => `${v.name} ${v.heightM.toFixed(1)}x${v.acrossM.toFixed(1)}m`).join(', ');
      console.info(
        `[palm] ${a.variants.length} palms, ${a.trisMesh} mesh tris total ` +
          `(${Math.round(a.trisMesh / a.variants.length)} per set), no atlas; ${shape}`
      );
    }
  };
  applyPalmOwnerSelector(spec);
  return spec;
}

/** SC1-S2 (planner 14:51): the two forms are chosen by the owner, not here. A palm has
 * no profile of its own - `treeLikeKinds` finds that this kind copies the tree ring, so
 * `profileIdFor` answers with the tree's profile: the fact written down once instead of
 * a second copy of the same metres (lod/profiles.ts).
 * `stampedSelector` reads and writes the instance's own memory and keeps `lodBuckets`
 * for the buckets themselves, so the shore arrives at the same stamped-transition
 * substrate as the grove - and a wrong id falls back to `lodBuckets` alone rather than
 * emptying the coast. */
function applyPalmOwnerSelector(spec: VegKindSpec<TreeAssets, TreeMaterialSet>): void {
  spec.profileId = (): string => profileIdFor(spec.name as LodKindKey) ?? 'tree_v1b';
  spec.selectBuckets = stampedSelector(spec.profileId(), lodBuckets); // near mesh / far mesh
}

export function createPalmSystem(
  deps: SystemDeps,
  veg: VegPool | null = null,
  budget?: FrameBudget
): System {
  return new VegStreamSystem({ ...deps, veg, budget }, palmSpec(deps.params));
}
