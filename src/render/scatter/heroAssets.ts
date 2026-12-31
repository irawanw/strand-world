/* heroAssets.ts (TB1) - grow the hero plants from ez-tree's OWN tuned presets.
 * Purpose: the shipped six trees are our presets with a flat bark colour; the
 * hero pair is what the brief asked for - "as realistic as possible" - which
 * means ez-tree's authored `oak_medium` shape (planner TB1 brief: "Load the
 * preset JSON through the existing applyPreset path") plus the PBR bark JPEGs
 * and colour leaf sprites the library ships and we used to feed only as alpha.
 *
 * Inputs: the WebGLRenderer (anisotropy only). Outputs: the two merged
 * geometries (the tree ranked, the bush carrying `aHeroC`), their leaf sprites,
 * the oak bark texture set, and the heights the placer sinks by.
 *
 * Invariants:
 * - Determinism: the presets' own seeds drive ez-tree's RNG (same tree in every
 *   shot, AGENTS.md); the tree's leaf rank comes from `applyTreeRank` with the
 *   world seed, variantIndex 0 - the hero is variant 0 of its own kind.
 * - The geometry contract: the tree mesh carries exactly the attributes the
 *   { TREE3D, HERO } program declares (aPart/aHeight/aBark/aDepth/aRank/aLeafC)
 *   and the bush mesh what { HERO } declares (aPart + aHeroC, the leaf-card
 *   face centre the hue jitter hashes).
 * - The presets are giants (oak_medium 67.9 m of summed lengths, bush_3 32.8 m,
 *   both in metres); HERO_V1.*Shape scales lengths into real sizes and the
 *   TRUNK radius (see presetFromJson for why only the trunk) BEFORE
 *   generation, because ez-tree bakes leaf cards off branch lengths.
 * How to change safely: generation is once at boot on the hero URL only; a
 * NaN preset fails here loudly (the same defect applyPreset guards) - the
 * hero is not in the stream, so nothing else can silently lose it. */
import * as THREE from 'three';
import type { Tree as EzTreeLike } from '@dgreenheck/ez-tree';
import { TREE_SPECIES } from '../../config/scatterKinds';
import { applyPreset, PRESETS, type BarkEnum, type BillboardEnum, type LeafEnum } from './treePresets';
import { presetFromJson, type HeroShapeRow } from './heroPresetJson';
import { mergeParts } from './mergeParts';
import { applyTreeRank } from './treeRank';
import { shadowGeometry } from './treeAssets';
import { BUSH_BARK } from './bushAssets';
import { HERO_V1 } from '../../config/hero';
import oakMediumRaw from '../../assets/hero/oak_medium.json?raw';
import bush3Raw from '../../assets/hero/bush_3.json?raw';
// Vendored from @dgreenheck/ez-tree/src/lib/assets/bark/ (MIT; the package's
// `exports` map exposes only the build entry, so the JPEGs cannot be imported
// from node_modules - recorded in assets/LICENSES.md).
import barkColorUrl from '../../assets/hero/oak_color_1k.jpg';
import barkNormalUrl from '../../assets/hero/oak_normal_1k.jpg';
import barkRoughUrl from '../../assets/hero/oak_roughness_1k.jpg';
import barkAoUrl from '../../assets/hero/oak_ao_1k.jpg';

/** The three ez-tree enum bags `applyPreset` maps onto (the library's own
 * types are unusable - same contained cast as treeAssets.ts). */
interface Enums {
  bark: BarkEnum;
  leaf: LeafEnum;
  bill: BillboardEnum;
}

/** The leaf-card face centre, per face (twigs 0): the hue jitter needs one
 * hash value per CARD, and the bush geometry has no per-leaf id - the face
 * centre is exactly that, written once here so the shader stays dumb. */
function addLeafCentres(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const part = geo.getAttribute('aPart') as THREE.BufferAttribute;
  const idx = geo.getIndex()!;
  const heroC = new Float32Array(pos.count * 3);
  for (let f = 0; f < idx.count; f += 3) {
    const a = idx.getX(f)!;
    const b = idx.getX(f + 1)!;
    const c = idx.getX(f + 2)!;
    if (part.getX(a)! <= 0.5) continue;
    const cx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
    const cy = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3;
    const cz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
    for (const v of [a, b, c]) {
      heroC[v * 3] = cx;
      heroC[v * 3 + 1] = cy;
      heroC[v * 3 + 2] = cz;
    }
  }
  geo.setAttribute('aHeroC', new THREE.BufferAttribute(heroC, 3));
}

function barkTex(url: string, srgb: boolean, renderer: THREE.WebGLRenderer): THREE.Texture {
  const tex = new THREE.TextureLoader().load(url);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

export interface HeroAssets {
  /** Merged tree mesh: bark + leaf cards + the ground mark, ranked (aRank,
   * aLeafC) with aHeight filled from the bounding box - the t3near contract. */
  treeGeo: THREE.BufferGeometry;
  treeLeaf: THREE.Texture;
  treeHeightM: number;
  /** Merged bush mesh (twigs + leaves) with aHeroC. */
  bushGeo: THREE.BufferGeometry;
  bushLeaf: THREE.Texture;
  bushHeightM: number;
  bark: { color: THREE.Texture; normal: THREE.Texture; rough: THREE.Texture; ao: THREE.Texture };
  tris: number;
  dispose(): void;
}

/** One generated prop: the merged mesh, the sprite its leaf cards carry, and
 * the drawn height the placer sinks by. */
interface BuiltProp {
  geo: THREE.BufferGeometry;
  leaf: THREE.Texture;
  heightM: number;
  /** The bark type `applyPreset` picked for this preset's species - handed to
   * the bush, which needs the tree's bark without naming a species in code. */
  barkType: EzTreeLike['options']['bark']['type'];
}

function finishProp(built: BuiltProp, renderer: THREE.WebGLRenderer, name: string): BuiltProp {
  built.leaf.colorSpace = THREE.SRGBColorSpace;
  built.leaf.anisotropy = renderer.capabilities.getMaxAnisotropy();
  built.leaf.name = name;
  return built;
}

/** Drop hairline triangles from an indexed geometry: a triangle longer than
 * `minLenM` whose altitude is under `minAltM` rasterises as a 1 px dark LINE,
 * never a surface. ez-tree zeroes the radius of the LAST section of every
 * final-level twig (tree.js "set radius to effectively zero"), so each twig
 * tip is a fan of exactly those slivers - the planner's "wires over the
 * crown" (TB1 review 01:58/02:36). The streamed far-bark LOD culls the same
 * artefact (treeRank's hairline rule); the hero is one full mesh with no far
 * variant, so the cull runs here, once, at boot. */
function pruneHairlines(geo: THREE.BufferGeometry, minLenM: number, minAltM: number): void {
  const idx = geo.getIndex()!;
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const p = pos.array as Float32Array;
  const keep: number[] = [];
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i) * 3, b = idx.getX(i + 1) * 3, c = idx.getX(i + 2) * 3;
    const ab = Math.hypot(p[a]! - p[b]!, p[a + 1]! - p[b + 1]!, p[a + 2]! - p[b + 2]!);
    const bc = Math.hypot(p[b]! - p[c]!, p[b + 1]! - p[c + 1]!, p[b + 2]! - p[c + 2]!);
    const ca = Math.hypot(p[c]! - p[a]!, p[c + 1]! - p[a + 1]!, p[c + 2]! - p[a + 2]!);
    const L = Math.max(ab, bc, ca);
    if (L <= minLenM) { keep.push(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)); continue; }
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const alt = Math.hypot(cx, cy, cz) / L;
    if (alt >= minAltM) keep.push(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
  }
  geo.setIndex(keep);
}

/** The hero oak's SHIPPED row: ez-tree's authored `oak_medium` plus the two TB1
 * overrides, which are the hero plant's look, so they are data on THIS row. The
 * tree lab grows its own row (config/oakLab.ts:OAK_LAB_SHAPE); see heroPresetJson.ts. */
export const HERO_OAK_SHAPE: HeroShapeRow = {
  name: 'hero_oak',
  raw: oakMediumRaw,
  // TB1 review 02:36: the authored 18 cards/branch left lime tufts at the twig
  // tips with the inner branch work bare (a winter oak). ez-tree only grows
  // leaves on the LAST level and already spreads them from leaves.start 0.05
  // along the twig, so density is the only lever: x3 merges the tufts into a
  // crown that hides the branch structure at 15 m. (Tris stay ~40k, one mesh.)
  leafMul: 3,
  // TB1 review 02:36 (d) + 03:06 (a): limbs read as straight sticks with one
  // hard elbow - each extra section is another gnarl control point, so the
  // limb bends in many small steps instead of one kink. Hero plants only.
  sections: 9
};

/** The hero oak: the row's preset through applyPreset (levels/sections/taper stay
 * the shipped mapping - the brief's "existing applyPreset path"), merged with
 * the ground mark and ranked for the { TREE3D, HERO } contract. */
function buildHeroTree(treeCtor: new () => EzTreeLike, enums: Enums, row: HeroShapeRow): BuiltProp {
  const oakBark = PRESETS.find((p) => p.species === 'broadleaf')!.bark;
  const preset = presetFromJson(
    row.raw, row.name, TREE_SPECIES[2]!, // broadleaf: the oak preset's own species
    HERO_V1.treeShape.lengthScale, HERO_V1.treeShape.radiusScale, oakBark
  );
  if (row.leafMul) preset.leaves = Math.round(preset.leaves * row.leafMul);
  const tree = new treeCtor();
  applyPreset(tree.options, preset, enums.bark, enums.leaf, enums.bill);
  if (row.sections) {
    // A number is the shipped row's TB1 fix: levels 0-1 only. A 4-list sets every
    // level, which is how a lab row gives the BRANCH and TWIG levels control points
    // too - with 1 section a twig is a straight needle, and ref10's shell is a cloud
    // of bent ones. `applyPreset` pins both maps for the whole game, so this is the
    // only way a row can ask for different ones.
    const s = row.sections;
    for (const level of [0, 1, 2, 3] as const) {
      const v = typeof s === 'number' ? (level < 2 ? s : 0) : s[level]!;
      if (!v) continue;
      tree.options.branch.sections[level] = v;
      tree.options.branch.segments[level] = v;
    }
  }
  if (row.gnarl) {
    const [g0, g1, g2, g3] = row.gnarl;
    tree.options.branch.gnarliness = { 0: g0, 1: g1, 2: g2, 3: g3 };
  }
  tree.generate();
  const mark = shadowGeometry();
  const geo = mergeParts(
    [
      { geo: tree.branchesMesh.geometry, part: 0 },
      { geo: tree.leavesMesh.geometry, part: 1 },
      { geo: mark, part: 2 }
    ],
    { bark: new THREE.Color(oakBark[0], oakBark[1], oakBark[2]), heightM: 0, crownNormals: true }
  );
  mark.dispose();
  const box = geo.boundingBox!;
  const ah = geo.getAttribute('aHeight') as THREE.BufferAttribute;
  for (let i = 0; i < ah.count; i++) ah.setX(i, box.max.y);
  // applyTreeRank (not rankTreeMesh): it WRITES aRank/aLeafC + the rank order
  // onto the geo - the TREE3D program reads those attributes, and a missing
  // one defaults to 0. Then the wire cull (see pruneHairlines).
  applyTreeRank(geo, 7, 0);
  pruneHairlines(geo, 0.15, 0.006);
  return {
    geo,
    leaf: (tree.leavesMesh.material as THREE.MeshPhongMaterial).map!,
    heightM: box.max.y,
    barkType: tree.options.bark.type
  };
}

/** The hero shrub: bush_3 - the bushiest of ez-tree's three (13 stems from the
 * ground with children[0]=13, level-1 attach at 14 % of the stem so leaves run
 * DOWN to the ground, and leaves.start 0.15 puts cards along the branch, not
 * only at the tip; bush_1/bush_2 attach at 53 %/64 % and read as a sapling on
 * a stick - the planner's TB1 review 01:58). Its authored leaf is PINE, but
 * the shrub wears the ASH sprite through the `birch` species pair like every
 * other hero leaf; the species also pairs the BARK, so patch it back to the
 * tree's oak, and the authored EVERGREEN type back too - applyPreset leaves
 * options.type at the deciduous default, which would grow a terminal leader
 * up the middle (a trunk) instead of the shrubby evergreen fan. */
function buildHeroBush(
  treeCtor: new () => EzTreeLike, enums: Enums, barkType: EzTreeLike['options']['bark']['type']
): BuiltProp {
  const preset = presetFromJson(
    bush3Raw, 'hero_bush', TREE_SPECIES[0]!, // birch: LEAF_SPRITE pairs it with the ash sprite
    HERO_V1.bushShape.lengthScale, HERO_V1.bushShape.radiusScale,
    [BUSH_BARK.r, BUSH_BARK.g, BUSH_BARK.b]
  );
  const bush = new treeCtor();
  applyPreset(bush.options, preset, enums.bark, enums.leaf, enums.bill);
  // bush_3's authored bark is the tree's type; the species pair cannot say it.
  bush.options.bark.type = barkType;
  bush.options.type = 'evergreen'; // bush_3's own type (see header)
  bush.generate();
  const geo = mergeParts(
    [
      { geo: bush.branchesMesh.geometry, part: 0 },
      { geo: bush.leavesMesh.geometry, part: 1 }
    ],
    { bark: BUSH_BARK.clone(), heightM: 0 }
  );
  addLeafCentres(geo);
  pruneHairlines(geo, 0.06, 0.004); // same 1 mm tip wires (tree.js zeroes the last
  // section radius at every final level); bush twigs are short, so a tighter minLen.
  return {
    geo,
    leaf: (bush.leavesMesh.material as THREE.MeshPhongMaterial).map!,
    heightM: geo.boundingBox!.max.y,
    barkType
  };
}

/** Grow the hero pair. `treeShape` is the LAST argument and defaults to the shipped
 * row, so the game's call (`HeroSystem`) cannot move; only `treelab.html` passes
 * `OAK_LAB_SHAPE`. The bush always grows its own shipped preset. */
export async function loadHeroAssets(
  renderer: THREE.WebGLRenderer, treeShape: HeroShapeRow = HERO_OAK_SHAPE
): Promise<HeroAssets> {
  // Deferred like the tree library's: 4 MB of embedded textures decode at
  // module-evaluation time and must not sit in the startup chunk.
  const { Tree: TreeCtor, BarkType, LeafType, Billboard } = await import('@dgreenheck/ez-tree');
  const enums: Enums = {
    bark: BarkType as unknown as BarkEnum,
    leaf: LeafType as unknown as LeafEnum,
    bill: Billboard as unknown as BillboardEnum
  };
  const tree = finishProp(buildHeroTree(TreeCtor, enums, treeShape), renderer, 'hero_leaf_oak');
  const bush = finishProp(buildHeroBush(TreeCtor, enums, tree.barkType), renderer, 'hero_leaf_ash');
  const bark = {
    color: barkTex(barkColorUrl, true, renderer),
    normal: barkTex(barkNormalUrl, false, renderer),
    rough: barkTex(barkRoughUrl, false, renderer),
    ao: barkTex(barkAoUrl, false, renderer)
  };
  const tris = ((tree.geo.index?.count ?? 0) + (bush.geo.index?.count ?? 0)) / 3;
  return {
    treeGeo: tree.geo,
    treeLeaf: tree.leaf,
    treeHeightM: tree.heightM,
    bushGeo: bush.geo,
    bushLeaf: bush.leaf,
    bushHeightM: bush.heightM,
    bark,
    tris,
    dispose() {
      tree.geo.dispose();
      bush.geo.dispose();
      tree.leaf.dispose();
      bush.leaf.dispose();
      for (const t of Object.values(bark)) t.dispose();
    }
  };
}
