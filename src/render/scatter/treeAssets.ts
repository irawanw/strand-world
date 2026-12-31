/* treeAssets.ts (V1b) - the six tree meshes and their 8-view impostor atlas,
 * generated once at boot.
 * Purpose: turn `@dgreenheck/ez-tree` (MIT) parameter blocks into what the
 * instanced renderer needs: three species x two shapes, each as ONE merged
 * BufferGeometry (bark + leaf cards, `aPart` says which) and ONE cylindrical
 * billboard whose uv points at the picture of itself taken from eight directions.
 * Inputs: the live WebGLRenderer (the atlas is baked with it, so no CPU readback).
 * Outputs: `TreeAssets` - variant geometries, the leaf alpha texture, the atlas,
 *   the atlas layout (views, cell px) and triangle counts for the stats panel.
 *
 * Layout:
 * - variant mesh: position / normal / uv / aPart (0 bark, 1 leaf) / aBark (this
 *   variant's linear bark colour, constant per vertex so it costs no instance bytes
 *   and lets a birch and a pine disagree) / aHeight (this variant's height at scale
 *   1, which the wind law needs). y = 0 at the root plate.
 * - variant billboard: one quad in the plane x = across, y = up, sized to the
 *   BAKE's ortho extents, uv 0..1 inside its atlas cell. 2 triangles.
 * - atlas: 8 columns (one per view azimuth) x one row per variant, `cellPx` cells,
 *   RGBA16F, LINEAR values, mipmapped. Column i is shot from azimuth i*45 deg
 *   (XZ, +Z = 0, toward +X), which is exactly the bin `impostor.vert.glsl` picks
 *   for a camera at that azimuth.
 *
 * Invariants:
 * - The atlas is ALBEDO + COVERAGE, never lit colour (the shrub rule): shading the
 *   bake would freeze this frame's sun on every tree past `lodM`.
 * - The bake cuts on the LEAF alpha only (`vLeaf`), not on every part: a twig's uv
 *   indexes the leaf texture at mostly-transparent pixels, and cutting there erases
 *   the trunk from its own picture (the bug the runtime shader documents).
 * - The billboard's world extents ARE the bake's extents (same `half`, same
 *   `cy`), so a branch that was 20 cm wide in the picture is 20 cm wide in the
 *   world: the mesh and the billboard crossfade without a size pop.
 * - Generation is deterministic: ez-tree's own RNG is seeded per preset, so the
 *   same six trees exist on every machine and in every screenshot. Which instance
 *   gets which one is decided by world/scatter/trees.ts, never here.
 * - Nothing here is per-instance or per-frame: 6 generations (~15 ms each under
 *   SwiftShader) plus 48 bake passes, once, in the deferred asset chunk.
 *
 * How to change safely: the presets below are the only knob for tree SHAPE. They
 *   are sized in metres and the shot `veg_grove` is the only frame where a trunk
 *   can be judged against a known height (the eye is 1.7 m); `vista` is where the
 *   billboard is judged. If a preset's measured height moves, re-check
 *   SCATTER_V1.tree.scaleMin/Max: the record's scale multiplies these numbers. */
import * as THREE from 'three';
import { SCATTER_V1 } from '../../config/scatter';
import { TREE_SPECIES, type TreeSpecies } from '../../config/scatterKinds';
// Only the OPTIONS type comes from the library (its enum types are unusable -
// see `BarkEnum` / `LeafEnum` / `BillboardEnum`); type-only keeps the 4 MB chunk deferred.
import type { Tree as EzTree } from '@dgreenheck/ez-tree';
import { waitForImage } from './textureReady';
import { mergeParts } from './mergeParts';
import { applyTreeRank, type TreeRanked } from './treeRank';
import { attachFarMeshes, meanLeafColour } from './treeFar';
import {
  ATLAS_CELL_PX,
  TREE_VIEWS,
  bakeAtlas,
  billboardGeometry
} from './impostorBake';
import {
  PRESETS,
  applyPreset,
  type BarkEnum,
  type BillboardEnum,
  type LeafEnum,
  type TreePreset
} from './treePresets';

export interface TreeVariant {
  name: string;
  /** The catalog row id this mesh came from (SC1-S3d), when it came from a row at all.
   * The grove's variant pick hashes on it; the invented v1 shapes have none and keep the
   * arithmetic they shipped with, which is what the live golden is made of. */
  id?: string;
  /* A species KEY, not `TreeSpecies`: the palm kind (V1c) reuses this geometry
   * layout and `mergeParts.ts`, and its only species is 'palm'. The
   * grove picker (world/scatter/trees.ts) still uses the closed TREE_SPECIES. */
  species: string;
  /** The generated tree: bark flat-coloured, leaves alpha-cutout cards. */
  mesh: THREE.BufferGeometry;
  /** The cylindrical billboard quad, uv 0..1 inside its atlas row. */
  billboard: THREE.BufferGeometry;
  heightM: number;
  acrossM: number;
  trisMesh: number;
  /** The leaf sprite's own mean over the pixels the cutout keeps (LINEAR): the
   * tree3d contrast-correction target (the paper's aggregate colour). Black until
   * `loadTreeAssets` has decoded and brightened the sprite; palms never set it. */
  leafMean: THREE.Color;
  /** `?tree3d=1` only (docs/arch/P2_TREE3D_BRIEF.md): the stochastic-leaf rank
   * layout of `mesh` plus the simplified-bark copy the `far` bucket draws. */
  tree3d?: {
    ranked: TreeRanked;
    farMesh: THREE.BufferGeometry;
    farBarkTris: number;
    /** TE3 (ez-tree only): the variant's own decimated `createGeometry(detail)` levels
     * for the `mid` and `far` buckets. When present those buckets draw these WHOLE -
     * branch rings, radial segments and leaves thinned together, cards enlarged to hold
     * the canopy cover - instead of a leaf-only rank prefix of `farMesh`. */
    lodMeshes?: { mid: THREE.BufferGeometry; far: THREE.BufferGeometry };
  };
}

export interface TreeAssets {
  /** The species keys this set holds, in the order the mesh materials are built
   * (trees: TREE_SPECIES; palms: ['palm']). */
  species: readonly string[];
  /** In TREE_SPECIES order, `TREE_VARIANTS_PER_SPECIES` per species: the record's
   * model index is `species * per + variant` (world/scatter/trees.ts). */
  variants: TreeVariant[];
  /** One leaf sprite per species (LEAF_SPRITE): the cards of a birch and a pine do
   * not read as the same leaf, so the mesh program cannot share one texture. */
  leaves: Record<string, THREE.Texture>;
  /** The baked albedo+coverage atlas (RGBA16F, linear, mipmapped), or null for a
   * kind that LODs to a cheaper mesh instead of a billboard (palms, V1c). */
  atlas: THREE.Texture | null;
  views: number;
  cellPx: number;
  trisMesh: number;
  dispose(): void;
}

/** Fail at boot if a generated tree has a non-finite vertex. ez-tree's failure
 * mode is silent NaN (see `applyPreset`'s level cap) and the only other trace is
 * THREE's bounding-box warning plus a grove missing from every shot, so name the
 * preset instead. Six geometries of a few thousand vertices, once at boot. */
function assertFinite(
  name: string,
  parts: readonly (readonly [string, THREE.BufferGeometry])[]
): void {
  for (const [what, geo] of parts) {
    const pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count * 3; i++) {
      if (!Number.isFinite(pos.array[i])) {
        throw new Error(
          `tree ${name}: ez-tree produced NaN in its ${what} geometry ` +
            '(a preset it cannot build - see applyPreset)'
        );
      }
    }
  }
}

/** The ground mark (V1b2): one unit quad, `aPart` 2, that the vertex shader lays
 * on the ground under the tree - see config/scatter.ts `treeShadow*` for why this
 * renderer draws a blob instead of projecting a shadow map it does not have.
 *
 * All four corners sit at the ORIGIN and the corner offsets ride in `uv`
 * (-1..1, the shader's ellipse space): the merged bounding box, which feeds the
 * wind law, the crumb rule and the billboard shell, must not grow by a shadow. */
export function shadowGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
  geo.setAttribute(
    'normal',
    new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3)
  );
  geo.setAttribute(
    'uv',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2)
  );
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  return geo;
}

/** Lift a leaf sprite in BYTE space (the shipped average of
 * (95,125,54) sRGB reads as straw; the target is ~(140,175,80)).
 *
 * Applied to the decoded pixels once, at boot, rather than as a shader uniform:
 * the mesh's leaf cards and the impostor bake then read the SAME brightened sprite
 * with no second place to tune, and no shipped asset is touched. Alpha is left
 * exactly as it is - the alpha is the cutout, and `cutoutThreshold` in
 * lib/cutout.glsl keys off the mip mean, which a colour-only change preserves. */
function brightenTexture(tex: THREE.Texture, gain: number): void {
  if (gain === 1) return;
  const img = tex.image as HTMLImageElement | HTMLCanvasElement | undefined;
  if (!img || !img.width || !img.height) {
    throw new Error(`${tex.name}: no decoded pixels to brighten`);
  }
  const w = img.width;
  const h = img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error(`${tex.name}: 2d context unavailable`);
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, w, h);
  const d = px.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = Math.min(255, (d[i] ?? 0) * gain);
    d[i + 1] = Math.min(255, (d[i + 1] ?? 0) * gain);
    d[i + 2] = Math.min(255, (d[i + 2] ?? 0) * gain);
  }
  g.putImageData(px, 0, 0);
  tex.image = canvas;
  tex.needsUpdate = true;
}

/** Finish a MERGED tree mesh (bark + leaf cards + the ground mark) into the
 * variant record BOTH tree loaders build - the v1 generator here and the ez-tree
 * loader (TE1, `ezTreeAssets.ts`), which differ only in where the mesh comes from:
 * `aHeight` = the box top (the wind law normalises a crown point by the tree's own
 * height), the billboard shell, and the optional stochastic leaf rank (P2a) whose
 * `farMesh` points at the SAME mesh until `attachFarMeshes` swaps in the
 * simplified-bark copy.
 * Call it AFTER any scale: the rank orders leaves by their size at the tree's REAL
 * size, and `heightM`/`acrossM` feed the wind law, the crumb rule and the picker. */
export function finishTreeVariant(
  mesh: THREE.BufferGeometry,
  name: string,
  species: string,
  rank: { seed: number; variantIndex: number } | null,
  id?: string
): TreeVariant {
  mesh.computeBoundingBox();
  const box = mesh.boundingBox!;
  const ah = mesh.getAttribute('aHeight') as THREE.BufferAttribute;
  for (let i = 0; i < ah.count; i++) ah.setX(i, box.max.y);
  // P2a: the stochastic leaf order (index + aRank + aLeafC) on the SAME geometry
  // the buckets then draw as drawRange prefixes. Null outside `?tree3d=1`.
  const ranked = rank ? applyTreeRank(mesh, rank.seed, rank.variantIndex) : undefined;
  return {
    name,
    ...(id === undefined ? {} : { id }),
    species,
    mesh,
    billboard: billboardGeometry(box),
    // The BOUNDING BOX, not ez-tree's `height`: the wind law and the crumb rule
    // both measure what the renderer actually draws, and the leaf cards stick out
    // past the branch tips.
    heightM: box.max.y,
    acrossM: Math.max(box.max.x - box.min.x, box.max.z - box.min.z),
    trisMesh: (mesh.index?.count ?? 0) / 3,
    leafMean: new THREE.Color(0, 0, 0),
    ...(ranked ? { tree3d: { ranked, farMesh: mesh, farBarkTris: 0 } } : {})
  };
}

/** Generate ONE preset: ez-tree geometry -> merged mesh with aHeight filled from
 * the bounding box, plus its billboard shell and the Phong material of its leaf
 * cards (the caller keeps ONE sprite per species from it). */function buildOneVariant(
  treeCtor: new () => EzTree,
  preset: TreePreset,
  enums: { bark: BarkEnum; leaf: LeafEnum; bill: BillboardEnum },
  shadowGeo: THREE.BufferGeometry,
  rank: { seed: number; variantIndex: number } | null
): { variant: TreeVariant; leafMat: THREE.MeshPhongMaterial } {
  const tree = new treeCtor();
  applyPreset(tree.options, preset, enums.bark, enums.leaf, enums.bill);
  tree.generate();

  const branchGeo = tree.branchesMesh.geometry;
  const leafGeo = tree.leavesMesh.geometry;
  assertFinite(preset.name, [
    ['branches', branchGeo],
    ['leaves', leafGeo]
  ]);
  const mesh = mergeParts(
    [
      { geo: branchGeo, part: 0 },
      { geo: leafGeo, part: 1 },
      // The ground mark, so a tree does not stand in full sun on bare ground.
      { geo: shadowGeo, part: 2 }
    ],
    // treeBarkGain: one lift here reaches the mesh and the impostor bake, because
    // the bake draws this same geometry with this same attribute - there is no
    // second place to tune.
    {
      bark: new THREE.Color(
        preset.bark[0] * SCATTER_V1.treeBarkGain,
        preset.bark[1] * SCATTER_V1.treeBarkGain,
        preset.bark[2] * SCATTER_V1.treeBarkGain
      ),
      heightM: 0, // aHeight is filled from the bounding box below
      crownNormals: true
    }
  );
  branchGeo.dispose();
  leafGeo.dispose();
  return {
    variant: finishTreeVariant(mesh, preset.name, preset.species, rank),
    leafMat: tree.leavesMesh.material as THREE.MeshPhongMaterial
  };
}

/** The six meshes + the decoded, brightened leaf sprites. Split out of
 * loadTreeAssets so the atlas bake reads as its own stage. */
async function buildVariants(
  renderer: THREE.WebGLRenderer,
  seed: number,
  tree3d: boolean
): Promise<{
  variants: TreeVariant[];
  leafTextures: Record<TreeSpecies, THREE.Texture>;
  trisMesh: number;
}> {
  // Deferred like the shrub's: this chunk is 4 MB of embedded textures that decode
  // at module-evaluation time, so it must not sit in the startup chunk (the
  // < 8 s first-frame budget). The specifier is a literal, so Vite still resolves
  // and code-splits it at build time.
  const { Tree, BarkType, LeafType, Billboard } = await import('@dgreenheck/ez-tree');
  // The library's enum types are unusable (see `BarkEnum`); the cast is contained
  // here so `applyPreset` and everything below it stay free of `any`.
  const enums = {
    bark: BarkType as unknown as BarkEnum,
    leaf: LeafType as unknown as LeafEnum,
    bill: Billboard as unknown as BillboardEnum
  };
  const variants: TreeVariant[] = [];
  const leaves: Partial<Record<TreeSpecies, THREE.Texture>> = {};
  let trisMesh = 0;
  /* One shared mark quad, merged into every variant (V1b2); mergeParts copies it,
   * so it is disposed once the six meshes exist. */
  const shadowGeo = shadowGeometry();

  for (const [variantIndex, preset] of PRESETS.entries()) {
    const built = buildOneVariant(
      Tree, preset, enums, shadowGeo,
      tree3d ? { seed, variantIndex } : null
    );
    trisMesh += built.variant.trisMesh;
    variants.push(built.variant);
    // One sprite per species is enough: the two birch shapes wear the same leaf.
    if (!leaves[preset.species]) {
      const map = built.leafMat.map;
      if (!map) throw new Error(`ez-tree gave ${preset.species} leaves no alpha texture`);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = renderer.capabilities.getMaxAnisotropy();
      map.name = `leaf_${preset.species}`;
      leaves[preset.species] = map;
    }
  }
  shadowGeo.dispose();

  const leafTextures = {} as Record<TreeSpecies, THREE.Texture>;
  for (const s of TREE_SPECIES) {
    const t = leaves[s];
    if (!t) throw new Error(`ez-tree gave ${s} leaves no alpha texture`);
    leafTextures[s] = t;
  }
  // The bake below reads the pixels, so every sprite has to be decoded first.
  await Promise.all(TREE_SPECIES.map((s) => waitForImage(leafTextures[s]!)));
  /* The sprite gain has to happen after the decode (there are no pixels before)
   * and before the bake (the atlas must hold the same leaves the cards do). */
  for (const s of TREE_SPECIES) brightenTexture(leafTextures[s]!, SCATTER_V1.treeSpecies[s].leafGain);
  return { variants, leafTextures, trisMesh };
}

/** Build the six variants and their atlas. Resolves once the leaf texture has
 * actually decoded, so the bake is never taken of an empty image.
 * `tree3d` (the `?tree3d=1` spike): the mesh gets the stochastic leaf rank and a
 * simplified-bark copy, and the impostor atlas is NOT baked (the path has no
 * billboard - 48 bake passes and the atlas texture stay unbuilt). */
export async function loadTreeAssets(
  renderer: THREE.WebGLRenderer,
  seed = 7,
  tree3d = false
): Promise<TreeAssets> {
  const { variants, leafTextures, trisMesh } = await buildVariants(renderer, seed, tree3d);
  if (tree3d) {
    for (const v of variants) v.leafMean = meanLeafColour(leafTextures[v.species as TreeSpecies]!);
    await attachFarMeshes(variants);
  }
  const atlas = tree3d ? null : bakeAtlas(renderer, variants, leafTextures);
  return {
    species: TREE_ASSET_SPECIES,
    variants,
    // Spread: the asset set's `leaves` is keyed by an open species string (the
    // palm kind adds 'palm'), while this loader builds the closed TREE_SPECIES map.
    leaves: { ...leafTextures } as Record<string, THREE.Texture>,
    atlas,
    views: TREE_VIEWS,
    cellPx: ATLAS_CELL_PX,
    trisMesh,
    dispose() {
      for (const v of variants) {
        v.mesh.dispose();
        v.billboard.dispose();
        v.tree3d?.farMesh.dispose();
      }
      for (const t of Object.values(leafTextures)) t.dispose();
      atlas?.dispose();
    }
  };
}

/** The species order this file builds in, for the caller's log line: the model
 * index is `species * TREE_VARIANTS_PER_SPECIES + variant`, so a mismatch between
 * this order and config/scatter.TREE_SPECIES would plant every species on the
 * wrong ground. Checked by treeSystem at boot. */
export const TREE_ASSET_SPECIES: readonly TreeSpecies[] = TREE_SPECIES;
