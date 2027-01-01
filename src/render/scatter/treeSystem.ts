/* treeSystem.ts (V1b) - the tree renderer: the same cell stream the rocks and the
 * shrubs use, six generated trees instead of scans, and a cylindrical billboard
 * past `lodM` that carries the forest to the horizon.
 *
 * Inputs: the scene/camera/renderer, `Params` (the GUI edits SCATTER_V1 in place),
 *   the `Config` (seed, `?veg=test`), the DEM map if one was loaded.
 * Outputs: one instanced draw per (variant, form) - 6 trees x {mesh, billboard} -
 *   `Params.tree` stats, and the `ready` promise the shot harness waits on.
 *
 * Layout: the instance record is the same 13 floats as the rocks (aXZ, aCuts,
 *   aRotTilt, aParams, aBirth); the mesh buckets carry three extra per-vertex attributes
 *   from the variant geometry (aPart, aBark, aHeight), the billboard buckets two
 *   (aHeight, plus the atlas cell the shader builds from aParams.z).
 *
 * Invariants:
 * - LOD is a CPU distance test against `cfg.lodM` (the stream's `lodSwitchSq`), so a
 *   bucket holds only records that want that form; the shader never branches on
 *   distance, and the two forms crossfade through the paired fades in
 *   treeMaterial.setFades.
 * - The model index is `species * TREE_VARIANTS_PER_SPECIES + variant` and the
 *   buckets are built in the SAME order as `assets.variants` (which is PRESETS
 *   order): the boot check below compares each variant's species against
 *   config/scatter.TREE_SPECIES, because a silent mismatch would plant every
 *   species on the ground whose gates its SHAPE does not belong to.
 * - `mesh.frustumCulled = false`: the ring walk is the culler (the rock rule).
 * - The asset build is deferred (a 4 MB library chunk) and runs on the main thread
 *   at boot: 6 generations plus 48 bake passes. It is NOT per-frame work and never
 *   runs per instance.
 *
 * How to change safely: a third form (a mid-LOD skeleton mesh) is a third geometry
 *   on the variant plus a third `lod` value in cellStream - which is a 2-bit field
 *   today (variant*2 + lod), so widen it there first. */
import { pageSearch } from '../../core/pageSearch';
import { SCATTER_V1 } from '../../config/scatter';
import { TREE3D_V1 } from '../../lod/tree3d';
import { REAL_V1 } from '../../config/realism';
import { ALL_CASCADES, FAR_CASCADES } from '../shadow/shadowCasters';
import { vegCastKilled, type VegKindShadowCaster } from './vegKindShadowCast';
import { TREE_SPECIES } from '../../config/scatterKinds';
import type { ModelSize } from '../../world/scatter/scatter';
import { createTreeScatter, defaultVariantCounts, type VariantIds } from '../../world/scatter/trees';
import { loadTreeAssets, type TreeAssets } from './treeAssets';
import { ezSoloKey, ezTreeOn, loadEzTreeAssets } from './ezTreeAssets';
import { createTreeMaterials, syncTreeLook, type TreeMaterialSet } from './treeMaterial';
import { farPrefixFor, leafPrefixFor } from './treeRank';
import { stampedSelector, tree3dBuckets } from './lodBuckets';
import type { FrameBudget } from '../../core/frameBudget';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import type { VegPool } from './vegRemote';
import { VegStreamSystem, type VegKindSpec } from './vegStreamSystem';
import type { SystemDeps } from '../../app/systemDeps';

/** The variant list must be species-major and cover TREE_SPECIES in order, but a
 * species may carry ANY number of meshes: v1 builds its 2 invented variants, the
 * ez-tree path (TE1) builds the 3 or 6 shipped presets its slot names (planner
 * 07:25 decision 1 - "derived from the data table, no hardcoded counts"). The
 * counts returned here ARE the prefix sum the picker uses, so the model index and
 * the mesh list can never disagree; v1's [2,2,2] keeps `species * 2` byte-identical. */
/** SC1-S3d: the variant ids behind the model index, species-major - but ONLY when every
 * loaded variant carries one. The ez-tree grove's do (they are catalog rows), the six
 * invented v1 shapes do not, and they keep the arithmetic they shipped with: the live
 * golden is that look's identity proof, so it must not move. */
function variantIdsOf(loaded: TreeAssets, counts: readonly number[]): VariantIds | undefined {
  if (!loaded.variants.every((v) => v.id !== undefined)) return undefined;
  const out: string[][] = [];
  let at = 0;
  for (const n of counts) {
    out.push(loaded.variants.slice(at, at + n).map((v) => v.id!));
    at += n;
  }
  return out;
}

function checkTreeVariants(loaded: TreeAssets): {
  assets: TreeAssets; counts: number[]; ids?: VariantIds;
} {
  const counts: number[] = [];
  for (const v of loaded.variants) {
    if (counts.length > 0 && v.species === TREE_SPECIES[counts.length - 1]) counts[counts.length - 1]!++;
    else if (v.species === TREE_SPECIES[counts.length]) counts.push(1);
    else throw new Error(`tree variant ${v.name} is a ${v.species}, slot ${counts.length} says ${TREE_SPECIES[counts.length] ?? 'nothing'}`);
  }
  if (counts.length !== TREE_SPECIES.length)
    throw new Error(`${counts.length} tree species loaded for ${TREE_SPECIES.length} placement rules`);
  const ids = variantIdsOf(loaded, counts);
  return ids ? { assets: loaded, counts, ids } : { assets: loaded, counts };
}

/** TE1 (planner 10:06 "wire ALL 15 ez-tree presets ... ON by default in real=1, v1
 * behind `?ezv1=1`"): the grove's SHAPE + TEXTURE source, and nothing else. Live
 * (real=0) never arms the ez path, so the shipped look and the live golden cannot
 * move; `?ezv1=1` puts the six invented v1 shapes back until the user accepts this
 * set (brief step 2). */
async function loadGrove(
  deps: SystemDeps, tree3d: boolean
): Promise<{ assets: TreeAssets; counts: number[]; ids?: VariantIds }> {
  const loaded = ezTreeOn()
    ? await loadEzTreeAssets(deps.renderer, import.meta.env.BASE_URL, tree3d, deps.config.seed)
    : await loadTreeAssets(deps.renderer, deps.config.seed, tree3d);
  return checkTreeVariants(loaded);
}

/** CP1.4: the generated tree casts, trunk and leaf cards. CP1.5 (planner 14:30)
 * moved it into ALL THREE splits: the mesh lives to lodM = 80 m, so a tree between
 * the 40 m seam and its own hand-over cast nothing and its shadow popped in at the
 * seam. The billboard casts too now, into c1+c2 only (`FAR_CASCADES`): it replaces
 * a tree at 80 m, so the 10 m map would spend a 2048^2 pass on something 80 m away,
 * and its cell is now baked toward the SUN, not the eye (impostor.vert.glsl's
 * SHADOW_PASS branch). */
const TREE_CASTERS: readonly VegKindShadowCaster[] = [
  { enabled: () => REAL_V1.shadow.casters.tree && !vegCastKilled('TREE'),
    nameSuffix: '_mesh', alphaTex: 'uLeaf', leafGated: true, cascades: ALL_CASCADES },
  { enabled: () => REAL_V1.shadow.casters.impostor && !vegCastKilled('IMPOSTOR'),
    nameSuffix: '_billboard', alphaTex: 'uAtlas', leafGated: false, cascades: FAR_CASCADES }
];

/** tree3d: the near bucket casts everywhere (same rule as the mesh), the mid
 * bucket only into the far splits; the far bucket (280 m+) does not - the depth
 * maps end before it. The shrink rides along for free: the depth material copies
 * the main material's defines and shares its uniforms (vegKindShadowCast). */
const TREE3D_CASTERS: readonly VegKindShadowCaster[] = [
  { enabled: () => REAL_V1.shadow.casters.tree && !vegCastKilled('TREE'),
    nameSuffix: '_t3near', alphaTex: 'uLeaf', leafGated: true, cascades: ALL_CASCADES },
  { enabled: () => REAL_V1.shadow.casters.tree && !vegCastKilled('TREE'),
    nameSuffix: '_t3mid', alphaTex: 'uLeaf', leafGated: true, cascades: FAR_CASCADES }
];

/** The boot line for the spike: leaves per variant and what the simplifier made
 * of the bark (the P2b report reads the same numbers from the console). */
function logTree3d(a: TreeAssets): void {
  const t = a.variants.map((v) => {
    const r = v.tree3d!;
    return `${v.name}: ${r.ranked.leafCount} leaves, bark ${r.ranked.barkIndexCount / 3} -> ${r.farBarkTris} tris`;
  }).join(' | ');
  console.info(
    `[tree3d] buckets near/mid/far caps 1/${TREE3D_V1.capMid}/${TREE3D_V1.capFar}, ` +
      `edges lodM ${SCATTER_V1.tree.lodM}+-${TREE3D_V1.overlapM} / mid ${TREE3D_V1.midM}+-${TREE3D_V1.overlapM}; ${t}`
  );
}

/** The (variant, lod) draw. Shipped: lod 0 mesh / lod 1 billboard. tree3d:
 * three drawRange buckets - near = the WHOLE ranked index (bark + mark + all
 * leaves), mid and far = the shared-attribute copy whose bark is the SIMPLIFIED
 * one (P2c step 2): mid draws its whole index (simplified bark + 35 % leaves),
 * far a drawRange prefix of it (simplified bark + 12 % leaves). */
function treeBucketSource(
  a: TreeAssets, m: TreeMaterialSet, variant: number, lod: number, tree3d: boolean
) {
  const v = a.variants[variant]!;
  if (!tree3d) {
    return {
      geometry: lod === 0 ? v.mesh : v.billboard,
      name: `${v.name}_${lod === 0 ? 'mesh' : 'billboard'}`,
      // a kind with no atlas LODs to the far mesh bag instead of a bake. TE1: the
      // ez path keys its materials by (species, leaf sprite), so the variant asks
      // its material set for the key; the shipped path returns the species.
      material: lod === 0
        ? m.mesh[m.keyOf ? m.keyOf(v.name) : v.species]
        : (m.impostor ?? m.meshFar[m.keyOf ? m.keyOf(v.name) : v.species]),
      extra: ['aHeight', 'aPart', 'aBark'] // wind height; bark flag + colour (mesh only)
    };
  }
  const t = v.tree3d!;
  const m3 = m.mesh3d!;
  // TE1: real=1 arms tree3d, so THIS is the grove's material path - the same
  // (species, leaf sprite) key the plain buckets use.
  const key = m.keyOf ? m.keyOf(v.name) : v.species;
  /* P2f: the P2d form of this hook was HALF-wired - it parsed `mid` and `far`
   * and used only `mark`, so "the far bucket draws the ground line" was never
   * actually demonstrated. A named part now really draws nothing: a bucket's
   * drawRange drops to 0, which is the one cut that cannot be undone by another
   * consumer of the same geometry. */
  const hide = new URLSearchParams(pageSearch()).get('t3hide') ?? '';
  const noMark = hide.includes('mark');
  const zero = (named: string): number => (hide.includes(named) ? 0 : 1);
  const midEnd = noMark
    ? t.farBarkTris * 3 + (leafPrefixFor(t.ranked, TREE3D_V1.capMid) - t.ranked.barkIndexCount)
    : farPrefixFor(t.ranked, t.farBarkTris, TREE3D_V1.capMid);
  const farEnd = noMark
    ? t.farBarkTris * 3 + (leafPrefixFor(t.ranked, TREE3D_V1.capFar) - t.ranked.barkIndexCount)
    : farPrefixFor(t.ranked, t.farBarkTris, TREE3D_V1.capFar);
  const T3_EXTRA = ['aHeight', 'aPart', 'aBark', 'aRank', 'aLeafC'] as const;
  /* TE3 (planner 13:26): an ez variant carries its own decimated levels, and a bucket
   * that draws one draws it WHOLE - the level IS the cut, so no drawRange prefix and no
   * rank cap. `midEnd`/`farEnd` stay the answer for the v1 grove (`?ezv1=1`), whose far
   * geometry is one shared mesh cut by rank. */
  const lodGeo = t.lodMeshes;
  const whole = (g: { index: { count: number } | null }): number => g.index?.count ?? 0;
  if (lod === 1) {
    return {
      geometry: lodGeo?.mid ?? t.farMesh, name: `${v.name}_t3mid`, material: m3.mid[key],
      extra: T3_EXTRA,
      drawRange: [0, (lodGeo ? whole(lodGeo.mid) : midEnd) * zero('mid')] as [number, number]
    };
  }
  if (lod === 2) {
    return {
      geometry: lodGeo?.far ?? t.farMesh, name: `${v.name}_t3far`, material: m3.far[key], extra: T3_EXTRA,
      drawRange: [0, (lodGeo ? whole(lodGeo.far) : farEnd) * zero('far')] as [number, number]
    };
  }
  return {
    geometry: v.mesh, name: `${v.name}_t3near`, material: m3.near[key],
    extra: T3_EXTRA,
    drawRange: [0, (t.ranked.barkIndexCount + t.ranked.leafIndexCount) * zero('near')] as [number, number]
  };
}

/** The P2a tree3d selector, now answered by the owner (SC1-S2): three MESH buckets,
 * and both of the far ones draw ACROSS every edge - mid enters at lodM - ov (still
 * inside near), leaves at midM + ov, far enters at midM - ov. Those metres are no
 * longer written here: they are the `tree3d` profile's boundaries (lod/profiles.ts,
 * read through lod/owner.ts), which owner.test.ts proves equal to the squared
 * thresholds this function still passes as the fallback.
 * The selector also gets this instance's own memory (`ctx.mem`, lodBuckets.ts), so the
 * form decision has a history. Today that changes nothing about what is submitted -
 * `stampedSelector` keeps this kind's own bucket arithmetic - and it is what makes the
 * next half of S2 (the GPU playing a stamped transition instead of re-deciding from its
 * own eye depth) a change of one file instead of four.
 * TE1 review rig: `?ezSolo=ash_small` narrows the VIEW to one grove kind, so a lab
 * sheet photographs a single preset. Placement and counts are untouched. */
function applyTree3dSelector(
  spec: VegKindSpec<TreeAssets, TreeMaterialSet>,
  names: () => readonly string[], lodOnSq: number, midOnSq: number, midOffSq: number
): void {
  spec.lodsPerVariant = 3;
  spec.profileId = (): string => 'tree3d';
  const soloCache = new Map<string, boolean>();
  const solo = ezSoloKey();
  // The grove's own bucket answer (three mesh buckets, both boundaries overlapping by
  // `overlapM`) handed to `stampedSelector`, which adds the instance's memory and asks
  // the owner only inside a hand-over band (lodBuckets.ts). A wrong profile id falls
  // back to these same thresholds, so a typo cannot empty the forest.
  const owner = stampedSelector('tree3d', (model, dSq, cardOnSq, meshOffSq, out) =>
    tree3dBuckets(model, dSq, meshOffSq, lodOnSq, midOnSq, midOffSq, out));
  spec.selectBuckets = (model, dSq, cardOnSq, meshOffSq, out, ctx) => {
    if (solo !== '') {
      // Names are fixed once `load` ran, so the per-model match is memoised: the
      // selector runs once per instance per frame, and a string compare per tree
      // per frame is the cost we are trying not to add to the walk.
      let keep = soloCache.get(solo + ':' + model);
      if (keep === undefined) {
        keep = (names()[model] ?? '').toLowerCase().replace(/ /g, '_').startsWith(solo);
        soloCache.set(solo + ':' + model, keep);
      }
      if (!keep) {
        // `out` is the planner's SHARED scratch array (cellPlanner.bucketIds) and
        // tree3dBuckets clears it itself; returning without clearing would leave
        // the previous instance's buckets in it and draw THIS tree in the wrong
        // bucket - a stray near tree at 300 m.
        out.length = 0;
        return;
      }
    }
    owner(model, dSq, cardOnSq, meshOffSq, out, ctx); // lod 0 near / 1 mid / 2 far
  };
}

/** The tree kind: lod 0 = the generated tree, lod 1 = its billboard. Crowns
 * stay in the sea's offscreen passes (the mirror reads as a shore with them).
 * `tree3d` (`?tree3d=1`, P2a): three MESH buckets (near all leaves / mid 35 % /
 * far 12 % + simplified bark), no billboard, no coin - see lod/tree3d.ts. */
function treeSpec(params: Params, tree3d: boolean): VegKindSpec<TreeAssets, TreeMaterialSet> {
  const cfg = SCATTER_V1.tree;
  const ov = TREE3D_V1.overlapM;
  const sq = (m: number): number => m * m;
  // TE1 (planner 07:25 decision 1): the per-species variant counts the LOADED meshes
  // gave us - v1 [2,2,2], ez-tree birch 3 / pine 3 / broadleaf 6. The picker and the
  // worker read THIS, never a hardcoded count; `?ezSolo=` resolves vs the names.
  let treeVariantCounts: number[] = defaultVariantCounts();
  let treeVariantIds: VariantIds | undefined;
  let treeVariantNames: string[] = [];
  const spec: VegKindSpec<TreeAssets, TreeMaterialSet> = {
    name: 'tree',
    workerKind: 'tree',
    cfg,
    stats: params.tree,
    seaPassTier: 'opaque',
    // the lab does NOT delete the forest: past plot + fade a tree is not an
    // instance (cellPlanner.keepInstance -> habitatLabHide), and inside the window
    // the shipped stand stays, because the composition has no tree layer to place
    enabled: () => SCATTER_V1.treeEnabled,
    offReason: 'off (SCATTER_V1.treeEnabled = false)',
    // mesh and billboard fade over the same band: a tree in it is in both draws
    // (tree3d: the same crossfadeM slot carries the 20 m bucket overlap)
    crossfadeM: () => (tree3d ? ov : cfg.fadeM),
    // TE1 (planner 10:06): only the SHAPE + TEXTURE source swaps here (loadGrove);
    // placement, buckets, wind and shadows are the shipped ones.
    load: async (deps) => {
      const grove = await loadGrove(deps, tree3d);
      treeVariantCounts = grove.counts;
      treeVariantIds = grove.ids;
      treeVariantNames = grove.assets.variants.map((v) => v.name);
      return grove.assets;
    },
    materials: (a) => createTreeMaterials(a, SCATTER_V1.treeMarkAlbedo, tree3d),
    sizes: (a) => a.variants.map((v): ModelSize => ({ heightM: v.heightM, acrossM: v.acrossM })),
    modelCount: (a) => a.variants.length,
    variantCounts: () => treeVariantCounts,
    variantIds: () => treeVariantIds,
    scatter: (seed, n, sizes, probe) =>
      createTreeScatter(seed, n, sizes, probe, SCATTER_V1.tree, SCATTER_V1, treeVariantCounts,
        treeVariantIds),
    bucket: (a, m, variant, lod) => treeBucketSource(a, m, variant, lod, tree3d),
    // CP1.4: the generated tree casts, trunk and leaf cards; see the two lists.
    shadowCaster: tree3d ? TREE3D_CASTERS : TREE_CASTERS,
    onRebuild(m, camX, camZ, _fadeLo, _fadeHi, scale) {
      m.u.uCamXZ.value.set(camX, camZ);
      syncTreeLook(m.u);
      // mesh out / billboard in over [lodM, lodM + fadeM]; the FAR edge is the stream's reach
      // (`drawM * scale`), not raw drawM: past it the walk packs nothing, so it is gone.
      m.setFades(cfg.lodM, cfg.drawM * scale, cfg.fadeM);
    },
    report(a) {
      params.tree.variants = a.variants.length;
      params.tree.tris = a.trisMesh + a.variants.length * 2;
      params.tree.atlasPx = a.cellPx;
      const shape = a.variants.map((v) => `${v.name} ${v.heightM.toFixed(1)}x${v.acrossM.toFixed(1)}m`).join(', ');
      console.info(
        `[tree] ${a.variants.length} trees, ${a.trisMesh} mesh tris total ` +
          `(${Math.round(a.trisMesh / a.variants.length)} per set), atlas ` +
          `${a.views} views x ${a.variants.length} rows of ${a.cellPx} px; ${shape}`
      );
      if (tree3d) logTree3d(a);
    }
  };
  if (tree3d) {
    applyTree3dSelector(spec, () => treeVariantNames,
      sq(cfg.lodM - ov), sq(TREE3D_V1.midM + ov), sq(TREE3D_V1.midM - ov));
  }
  return spec;
}

export function createTreeSystem(
  deps: SystemDeps,
  veg: VegPool | null = null,
  budget?: FrameBudget
): System {
  return new VegStreamSystem({ ...deps, veg, budget }, treeSpec(deps.params, deps.config.tree3d));
}
