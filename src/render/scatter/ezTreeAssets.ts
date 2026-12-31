/* ezTreeAssets.ts (TE1) - the grove's trees from ez-tree v2.0.0's OWN presets,
 * loaded AS SHIPPED. Purpose: replace the six invented v1 shapes with the twelve
 * shipped tree presets (4 species x small/medium/large), each wearing its OWN
 * bark set (PBR colour+normal+roughness) and its OWN leaf sprite as COLOUR, per
 * the TE1 brief (user 05:50 "use all of kind of tree and brush and leaves from
 * there rather to invent ourself"). The preset JSON is applied verbatim
 * (`loadPreset`); this file adds only the placement scale (config/ezTreeKinds
 * `EZ_SLOTS.scale`) and the seed the picker already varies.
 *
 * Inputs: the WebGLRenderer (leaf/bark textures + the atlas bake). Outputs: the
 * same `TreeAssets` the shipped instancer consumes (`species`/`variants`/
 * `leaves`/`atlas`), PLUS `bark` (the per-species PBR bark set) so the material
 * step binds real wood, and `leafSprite` (which sprite each variant wears).
 *
 * Invariants:
 * - The geometry contract is IDENTICAL to treeAssets.ts (aPart/aBark/aHeight +
 *   the shadow mark, crownNormals), so the instancer, the wind law and the
 *   billboard bake are unchanged - only the SHAPE source and the bark differ.
 * - Determinism: each preset carries its own seed and ez-tree's RNG is seeded
 *   from it, so the same twelve trees exist on every machine and shot.
 * - The presets are giants (24-70 m); `scale` shrinks the MERGED geometry so the
 *   bounding box (which feeds heightM/acrossM, the wind law, the crumb rule and
 *   the billboard shell) is the REAL tree, not the giant.
 * - bark/leaf textures come from the public/eztree pack (tools/fetch_eztree.mjs);
 *   a missing texture fails the load loudly (a grove with no bark is not a
 *   grove). The v1 path stays one URL away (`?ezv1=1`) until the user accepts.
 * How to change safely: the KINDS live in config/ezTreeKinds.ts, not here; to
 * add a kind add a slot row there. To re-vendor, run tools/fetch_eztree.mjs and
 * the ezTreeKinds test re-pins the JSONs. */
import * as THREE from 'three';
import { SCATTER_V1 } from '../../config/scatter';
import {
  EZ_SLOTS, EZ_PRESETS, EZ_LOD_DETAIL, ezPreset, ezBarkUrls, ezLeafUrl,
  type EzBarkSet, type EzLeaf
} from '../../config/ezTreeKinds';
import { ezLodOn } from './ezGate';
import { treeFromPreset, type EzTreeLike } from './ezTreeLoad';
import { mergeParts } from './mergeParts';
import {
  finishTreeVariant, shadowGeometry, type TreeAssets, type TreeVariant
} from './treeAssets';
import { attachFarMeshes, meanLeafColour } from './treeFar';
import { waitForImage } from './textureReady';

/** TE1 (planner 10:06, user 09:20 "pivot the deploy all tree and bush variant"): the
 * ez-tree grove is the DEFAULT in real=1; the six invented v1 shapes stay one URL away
 * at `?ezv1=1` until the user accepts this set (brief step 2). Live (real=0) never arms
 * it, so the shipped look and the live golden cannot move.
 * The two gates now live in `ezGate.ts` - the shrub kind reads the same switches and
 * must not import this module's tree-loader graph to ask a URL question - and are
 * re-exported here so every existing importer of `ezTreeAssets` is unchanged. */
export { ezTreeOn, ezSoloKey } from './ezGate';

/** The per-species PBR bark set the loader resolved from the pack. */
export interface EzBarkMaps {
  color: THREE.Texture;
  normal: THREE.Texture;
  roughness: THREE.Texture;
}

/** What the shipped `TreeAssets` plus the two extra maps the material step needs. */
export interface EzTreeAssets extends TreeAssets {
  bark: Record<string, EzBarkMaps>;
  /** which leaf sprite each variant (by name) wears - a broadleaf is oak or ash. */
  leafSprite: Record<string, EzLeaf>;
  /** the four sprites by name, so a draw can bind the ONE sprite its variants wear
   * (the shipped `leaves` map is per species, which cannot carry oak AND ash). */
  ezLeaves: Record<string, THREE.Texture>;
  /** the preset's bark uv tile (wraps per unit), per variant, from its JSON. */
  barkTile: Record<string, number>;
}

/** The vendored Tree, structurally - the shape both grove loaders work against, and the
 * reason `ezTreeLoad.ts` exists. Re-exported so callers keep one import path. */
export type { EzTreeLike } from './ezTreeLoad';

/** The mean linear-luma a bark colour map would tint `aBark` with, so the flat
 * bark of the interim path (and the billboard bake) matches the wood's own map
 * instead of an invented colour. `fallback` is used until the map decodes. */
function barkMean(color: THREE.Texture, fallback: readonly [number, number, number]): THREE.Color {
  const img = color.image as HTMLImageElement | HTMLCanvasElement | undefined;
  if (!img || !img.width) return new THREE.Color(fallback[0], fallback[1], fallback[2]);
  const w = 32;
  const h = 32;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return new THREE.Color(fallback[0], fallback[1], fallback[2]);
  g.drawImage(img, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;
  let r = 0;
  let gg = 0;
  let b = 0;
  for (let i = 0; i < px.length; i += 4) {
    r += px[i]!;
    gg += px[i + 1]!;
    b += px[i + 2]!;
  }
  const n = px.length / 4;
  return new THREE.Color(r / n / 255, gg / n / 255, b / n / 255).multiplyScalar(SCATTER_V1.treeBarkGain);
}

/** ONE preset -> one merged variant mesh, as-shipped shape scaled to real size.
 * Pure (no textures, no DOM): the branches+leaves of a configured tree merged
 * with the shadow mark, scaled by `scale`, `aHeight` filled from the box. Exported
 * so ezTreeAssets.test.ts grows all 15 presets in Node and asserts they are
 * finite, real-sized and bark/leaf-correct.
 * `rank` (the tree3d buckets, P2a): the SAME stochastic leaf order the v1 loader
 * writes (`applyTreeRank`), so the mid/far bags are drawRange prefixes of this
 * mesh. Without it `treeBucketSource` has no `v.tree3d` and the tree3d path
 * cannot draw an ez variant at all - which is why arming tree3d here, not in
 * `treeSystem`, is the whole job.
 * TE3 (planner 13:26) also grew the option of drawing `mid`/`far` from the generator's
 * own decimated levels instead of a rank prefix; it is measured, not shipped, and lives
 * behind `?ezLod=1` - see `ezLodOn` for the numbers and why the prefix cut won. */
export function ezVariantGeometry(
  tree: EzTreeLike,
  name: string,
  species: string,
  scale: number,
  shadowGeo: THREE.BufferGeometry,
  barkColor: THREE.Color,
  rank: { seed: number; variantIndex: number } | null = null,
  id?: string
): TreeVariant {
  const full = tree.createGeometry({ ...EZ_LOD_DETAIL.near });
  const pos = full.branches.getAttribute('position');
  for (let i = 0; i < pos.count * 3; i++) {
    if (!Number.isFinite(pos.array[i]!)) throw new Error(`tree ${name}: ez-tree NaN in branches`);
  }
  const mesh = mergeParts(
    [
      { geo: full.branches, part: 0 },
      { geo: full.leaves, part: 1 },
      { geo: shadowGeo, part: 2 }
    ],
    { bark: barkColor, heightM: 0, crownNormals: true }
  );
  full.branches.dispose();
  full.leaves.dispose();
  if (scale !== 1) mesh.scale(scale, scale, scale);
  // The rank runs on the SCALED mesh: it orders leaves by their size at the tree's
  // real size, so ranking the 24-70 m giant would keep the wrong leaves.
  const v = finishTreeVariant(mesh, name, species, rank, id);
  /* TE3 (planner 13:26): the two far buckets get ez-tree's OWN decimated levels instead
   * of a rank-pruned prefix of this mesh. Same recipe, same scale, same rank seed - the
   * rank is not used to cut these (they draw whole), but `aRank`/`aLeafC` are what the
   * tree3d vertex shader shrinks a dying leaf toward, so every bucket geometry must
   * carry them. `mid`/`far` are only built when tree3d is armed (rank != null), because
   * nothing else draws them. */
  if (rank && v.tree3d && ezLodOn()) {
    const level = (detail: Record<string, number>): THREE.BufferGeometry => {
      const g = tree.createGeometry({ ...detail });
      const m = mergeParts(
        [
          { geo: g.branches, part: 0 },
          { geo: g.leaves, part: 1 },
          { geo: shadowGeo, part: 2 }
        ],
        { bark: barkColor, heightM: 0, crownNormals: true }
      );
      g.branches.dispose();
      g.leaves.dispose();
      if (scale !== 1) m.scale(scale, scale, scale);
      return m;
    };
    v.tree3d.lodMeshes = {
      mid: finishTreeVariant(level({ ...EZ_LOD_DETAIL.mid }), `${name}_mid`, species, rank).mesh,
      far: finishTreeVariant(level({ ...EZ_LOD_DETAIL.far }), `${name}_far`, species, rank).mesh
    };
  }
  return v;
}

/** Load the three bark sets + four leaf sprites the presets reference. */
async function loadTextures(
  renderer: THREE.WebGLRenderer,
  base: string
): Promise<{ bark: Record<EzBarkSet, EzBarkMaps>; leaves: Record<EzLeaf, THREE.Texture> }> {
  const loader = new THREE.TextureLoader();
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const sets = [...new Set(EZ_PRESETS.map((p) => p.bark))] as EzBarkSet[];
  const leafNames = [...new Set(EZ_PRESETS.map((p) => p.leaf))] as EzLeaf[];
  const load = (url: string, srgb: boolean, name: string): Promise<THREE.Texture> =>
    loader.loadAsync(url).then((t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = aniso;
      t.name = name;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    });
  const bark = {} as Record<EzBarkSet, EzBarkMaps>;
  const leaves = {} as Record<EzLeaf, THREE.Texture>;
  await Promise.all([
    ...sets.map(async (s) => {
      const u = ezBarkUrls(s, base);
      bark[s] = {
        color: await load(u.color, true, `bark_${s}_color`),
        normal: await load(u.normal, false, `bark_${s}_normal`),
        roughness: await load(u.roughness, false, `bark_${s}_rough`)
      };
    }),
    ...leafNames.map(async (l) => {
      leaves[l] = await load(ezLeafUrl(l, base), true, `leaf_${l}`);
    })
  ]);
  return { bark, leaves };
}

/** The species order the loader emits: the tree slots in EZ_SLOTS order (the
 * shrub slot is the bush kind's own loader, not this one). */
const TREE_SLOTS = EZ_SLOTS.filter((s) => s.slot !== 'bush').map((s) => s.slot);

/** Grow the ez-tree grove: the twelve tree presets as-shipped, in the three
 * species slots, plus their bark sets and leaf sprites. Bushes (bush_1/2/3) are
 * the shrub kind's own loader; this builds the TREE kind.
 * `tree3d` (real=1 arms it): each mesh gets the leaf rank and the shared-attribute
 * far copy (`attachFarMeshes`), i.e. OUR pruning buckets. Planner decision 3 said
 * fill the buckets from `createGeometry(detail)` levels IF walk+fly stay smooth and
 * no-pop; the rank path is the same buckets the reviewed v1 grove uses, so the
 * handover law is unchanged and the brief's "otherwise keep our buckets and write
 * why" applies (docs/arch/P2_REPORT.md TE1). */
export async function loadEzTreeAssets(
  renderer: THREE.WebGLRenderer,
  base = '/',
  tree3d = false,
  seed = 7
): Promise<EzTreeAssets> {
  const { Tree } = await import('../../../vendor/ez-tree/ez-tree.es.js');
  const { bark, leaves } = await loadTextures(renderer, base);
  const shadowGeo = shadowGeometry();
  const variants: TreeVariant[] = [];
  const leafSprite: Record<string, EzLeaf> = {};
  const barkTile: Record<string, number> = {};
  const barkBySpecies: Record<string, EzBarkMaps> = {};
  const leavesBySpecies: Record<string, THREE.Texture> = {};
  let trisMesh = 0;
  for (const slotSlot of TREE_SLOTS) {
    const slot = EZ_SLOTS.find((s) => s.slot === slotSlot)!;
    barkBySpecies[slotSlot] = bark[ezPreset(slot.presets[0]!).bark];
    for (const presetName of slot.presets) {
      const preset = ezPreset(presetName);
      const tree = treeFromPreset(Tree, preset);
      const variant = ezVariantGeometry(
        tree, presetName, slotSlot, slot.scale, shadowGeo,
        barkMean(bark[preset.bark].color, [0.06, 0.05, 0.04]),
        tree3d ? { seed, variantIndex: variants.length } : null,
        preset.id
      );
      trisMesh += variant.trisMesh;
      leafSprite[presetName] = preset.leaf;
      barkTile[presetName] = 1;
      variant.leafMean = meanLeafColour(leaves[preset.leaf]);
      variants.push(variant);
      leavesBySpecies[slotSlot] ??= leaves[preset.leaf];
    }
  }
  shadowGeo.dispose();
  await Promise.all(Object.values(leaves).map((t) => waitForImage(t)));
  const atlas = null; // tree3d has no billboard, so no impostor bake (same as v1)
  // The mid/far bags draw from this copy: the bark is the meshopt-simplified one,
  // the leaves are still a drawRange prefix of the ranked index (treeFar.ts).
  if (tree3d) await attachFarMeshes(variants);
  return {
    species: TREE_SLOTS.slice(),
    variants,
    leaves: leavesBySpecies,
    atlas,
    views: 0,
    cellPx: 0,
    trisMesh,
    bark: barkBySpecies,
    leafSprite,
    ezLeaves: leaves,
    barkTile,
    dispose() {
      for (const v of variants) {
        v.mesh.dispose();
        v.billboard.dispose();
      }
      for (const set of Object.values(bark)) {
        set.color.dispose();
        set.normal.dispose();
        set.roughness.dispose();
      }
      for (const t of Object.values(leaves)) t.dispose();
    }
  };
}
