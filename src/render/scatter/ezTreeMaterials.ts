/* ezTreeMaterials.ts (TE1) - the ez-tree grove's OWN material rows: each group wears
 * its preset's OWN bark (colour + normal + roughness) and its OWN leaf sprite.
 *
 * Purpose: the shipped tree material code builds ONE material per species, which is
 * right for v1's invented shapes and wrong here, because the broadleaf slot carries
 * both the oak and the ash presets - two different sprites on one species. So the
 * grove keys its materials by `(species, leaf sprite)`: four groups today
 * (aspen / pine / oak / ash), i.e. the draws go 3 -> 4 per LOD, not one per variant.
 * Inputs: the loaded `EzTreeAssets` + the resolved program sources and the shared
 * uniform bag. Outputs: `ezGroupRows` (the data: key, sprite, crown mean, bark
 * uniforms) plus `buildEzGroups` (the plain mesh + far-fade materials).
 * Invariants:
 * - The shading is the TB1 HERO terms (`shaders/lib/heroShade.glsl`), which already
 *   do PBR bark + the leaf sprite's own colour + the rim lobe, and were planner-
 *   reviewed in TB1. Nothing new is shaded here, so no third bark look exists.
 * - NO new AO map (planner 07:25 decision 2: "ez-tree v2 dropped AO for Bark001
 *   itself; keep our crown AO (aDepth) + the bark roughness map"), so `uBarkAO` is a
 *   white 1x1 and `heroBarkAO()` resolves to 1.0 - a no-op.
 * - real=1 arms `tree3d`, so in the shipped real-mode build these rows feed the
 *   THREE-bucket bag (near/mid/far) in treeMaterial.ts, not only the plain `mesh`
 *   map; both consume the SAME rows, so a group cannot look different per LOD path.
 * - HERO compiles WITHOUT TREE3D now: `tree.vert.glsl` used to declare `vLeafHue`
 *   inside its TREE3D block while writing it outside, so the combo never compiled;
 *   the shadow depth program builds its own defines and never inherits HERO.
 * How to change safely: the KINDS (which sprite, which bark) live in
 * config/ezTreeKinds.ts; this file only turns that data into uniform bags. */
import * as THREE from 'three';
import { HERO_V1 } from '../../config/hero';
import { makeVegMaterial } from './vegGroundRig';
import type { TreeAssets } from './treeAssets';
import type { EzBarkMaps, EzTreeAssets } from './ezTreeAssets';

/** One material key: the preset's own bark + the sprite's own colour. */
export interface EzGroupRow {
  /** `mesh`/`meshFar`/`mesh3d` key: `<species>|<leaf sprite>`. */
  key: string;
  leaf: THREE.Texture;
  /** the crown mean of THIS group (the shader's aggregate leaf colour term). */
  mean: THREE.Color;
  /** the HERO bark uniforms; empty for a v1 row. */
  wood: Record<string, THREE.IUniform>;
  /** extra defines this row's material carries (`{}` for a v1 row). */
  defines: Record<string, string>;
}

/** The white 1x1 that stands in for a bark AO map - see the invariant above. One
 * texture for every group: it is a constant, not a per-material resource. */
let whiteAo: THREE.Texture | null = null;
function whiteAoTexture(): THREE.Texture {
  if (whiteAo === null) {
    whiteAo = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
    whiteAo.needsUpdate = true;
  }
  return whiteAo;
}

/** Group the loaded variants by `(species, leaf sprite)`, in variant order. */
export function ezGroupRows(assets: TreeAssets, ez: EzTreeAssets): EzGroupRow[] {
  const rows: EzGroupRow[] = [];
  const byKey = new Map<string, EzGroupRow>();
  // The grove's OWN back-light value (HERO_V1.leaf.thicknessEz): the hero tree was
  // reviewed at 0.7, the streamed grove at that value reads as glowing pale cards
  // against the meadow (see the config comment + tools/te1_leaf_luma.py numbers).
  const hero = new THREE.Vector4(
    HERO_V1.bark.tile, HERO_V1.leaf.hueJitter, HERO_V1.leaf.thicknessEz, HERO_V1.bark.normalGainEz
  );
  // TE2 (planner 13:26): the grove's albedo gains (bark, leaf). The hero plant's bag
  // writes (1, 1), so `?hero=1` renders exactly as reviewed.
  const heroGain = new THREE.Vector3(
    HERO_V1.bark.gainEz, HERO_V1.leaf.gainEz, HERO_V1.leaf.satEz
  );
  const tint = new THREE.Color(HERO_V1.leaf.tint[0], HERO_V1.leaf.tint[1], HERO_V1.leaf.tint[2]);
  for (const v of assets.variants) {
    const leaf = ez.leafSprite[v.name] ?? 'ash';
    const key = `${v.species}|${leaf}`;
    if (byKey.has(key)) continue;
    const bark: EzBarkMaps = ez.bark[v.species]!;
    const row: EzGroupRow = {
      key,
      leaf: ez.ezLeaves[leaf]!,
      mean: v.leafMean.clone(),
      wood: {
        uBarkColor: { value: bark.color },
        uBarkNormal: { value: bark.normal },
        uBarkRough: { value: bark.roughness },
        uBarkAO: { value: whiteAoTexture() },
        uHero: { value: hero },
        uHeroTint: { value: tint },
        uHeroGain: { value: heroGain }
      },
      defines: { HERO: '' }
    };
    byKey.set(key, row);
    rows.push(row);
  }
  return rows;
}

export interface EzMeshes {
  mesh: Record<string, THREE.ShaderMaterial>;
  meshFar: Record<string, THREE.ShaderMaterial>;
  /** variant name -> the KEY its materials live under. */
  keyOf: Map<string, string>;
}

/** One material pair (near + far fade) per group, for the non-tree3d path. */
export function buildEzGroups(
  assets: TreeAssets,
  ez: EzTreeAssets,
  rows: EzGroupRow[],
  meshV: string,
  frag: string,
  base: Record<string, unknown>,
  fades: () => Record<string, THREE.IUniform>
): EzMeshes {
  const mesh: Record<string, THREE.ShaderMaterial> = {};
  const meshFar: Record<string, THREE.ShaderMaterial> = {};
  const keyOf = new Map<string, string>();
  for (const v of assets.variants) keyOf.set(v.name, `${v.species}|${ez.leafSprite[v.name] ?? 'ash'}`);
  for (const r of rows) {
    const leaf = { value: r.leaf };
    mesh[r.key] = makeVegMaterial(`tree.mesh.${r.key}`, meshV, frag, base,
      { ...fades(), uLeaf: leaf, ...r.wood }, r.defines);
    meshFar[r.key] = makeVegMaterial(`tree.far.${r.key}`, meshV, frag, base,
      { ...fades(), uLeaf: leaf, ...r.wood }, r.defines);
  }
  return { mesh, meshFar, keyOf };
}
