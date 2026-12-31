/* bushEzAssets.ts (TE1) - the shrubs from ez-tree v2.0.0's OWN shipped presets.
 * Purpose: bush_1/2/3 as the library ships them, instead of the three hand-written
 * parameter blocks in bushAssets.ts (planner brief 06:00: "we need to use all of
 * kind of tree and brush and leaves from there rather to invent ourself").
 * Inputs: the live WebGLRenderer (the sprites + the card-atlas bake). Outputs: the
 * same `BushAssets` the shipped shrub system consumes, so the LOD hand-over, the
 * shadow casters and the wind law are untouched.
 * Invariants:
 * - A preset is applied VERBATIM (`loadPreset`): shape, seed, bark and leaf sprite
 *   are the library's. This file adds only the placement scale (EZ_BUSH_SCALE) and
 *   ez-tree's own LOD thinning (EZ_BUSH_DETAIL) - both data in config/ezTreeKinds,
 *   never a shape edit.
 * - Each variant wears its preset's OWN sprite (bush_1 ash, bush_2 aspen, bush_3
 *   pine), so `leafByVariant` has one entry per variant and the atlas bake switches
 *   uLeaf per variant; a shared sprite would paint ash leaves on the pine bush.
 * - The twig colour stays the flat BUSH_BARK: a shrub twig is millimetres wide and
 *   the shrub shader draws no bark map (bush.frag.glsl); the LEAVES carry the
 *   sprite's own colour, which is the brief's material rule.
 * - Variant names are the preset FILE names (bush_1), which is what `?ezSolo=`
 *   matches, exactly like the grove's kinds.
 * How to change safely: the kind list and the scales live in config/ezTreeKinds.ts;
 * re-run tools/ez_bush_probe.mjs after a re-vendor and re-shoot `veg_bush_at`. */
import * as THREE from 'three';
import { EZ_SLOTS, EZ_BUSH_SCALE, EZ_BUSH_DETAIL, ezPreset, ezLeafUrl, type EzLeaf } from '../../config/ezTreeKinds';
import { treeFromPreset } from './ezTreeLoad';
import { waitForImage } from './textureReady';
import { mergeParts } from './mergeParts';
import { bakeAtlas, cardGeometry, packBushAssets, type BushAssets, type BushVariant } from './bushAssets';

/** The shrub presets, read off the habitat table so the kind list lives in ONE place. */
const EZ_BUSH_PRESETS = EZ_SLOTS.find((s) => s.slot === 'bush')!.presets;

/** Load the sprites the bush presets name (ash/aspen/pine) from the shipped pack.
 * Clamp-to-edge: a leaf card samples the sprite 0..1, and a Repeat wrap would bleed
 * the opposite edge into the cutout silhouette. */
async function loadBushSprites(renderer: THREE.WebGLRenderer): Promise<Record<string, THREE.Texture>> {
  const loader = new THREE.TextureLoader();
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const names = [...new Set(EZ_BUSH_PRESETS.map((n) => ezPreset(n).leaf))] as EzLeaf[];
  const out: Record<string, THREE.Texture> = {};
  await Promise.all(names.map(async (l) => {
    const t = await loader.loadAsync(ezLeafUrl(l, import.meta.env.BASE_URL));
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = aniso;
    t.name = `bush_leaf_${l}`;
    out[l] = t;
  }));
  // The bake and the cutout both sample these immediately; an undecoded image is
  // alpha 0 and every pixel of the shrub is discarded (the V1a symptom, above).
  await Promise.all(Object.values(out).map((t) => waitForImage(t)));
  return out;
}

/** The ez-tree v2 shrubs: Bush 1/2/3 as shipped, each on its own sprite, plus the
 * same baked card atlas the v1 shrubs use (the LOD hand-over law is unchanged). */
export async function loadEzBushAssets(renderer: THREE.WebGLRenderer): Promise<BushAssets> {
  // The vendored v2 build (MIT, pinned at 9eac30e): the same module the grove uses,
  // so there is exactly one ez-tree geometry generator in the app.
  const { Tree } = await import('../../../vendor/ez-tree/ez-tree.es.js');
  const sprites = await loadBushSprites(renderer);
  const variants: BushVariant[] = [];
  const leafByVariant: THREE.Texture[] = [];
  for (const presetName of EZ_BUSH_PRESETS) {
    const preset = ezPreset(presetName);
    const tree = treeFromPreset(Tree, preset);
    const g = tree.createGeometry({ ...EZ_BUSH_DETAIL });
    const mesh = mergeParts([
      { geo: g.branches, part: 0 },
      { geo: g.leaves, part: 1 }
    ]);
    g.branches.dispose();
    g.leaves.dispose();
    const scale = EZ_BUSH_SCALE[presetName] ?? 1;
    if (scale !== 1) mesh.scale(scale, scale, scale);
    mesh.computeBoundingBox();
    const box = mesh.boundingBox!;
    const tris = (mesh.index?.count ?? 0) / 3;
    variants.push({
      // The FILE name (bush_1), so `?ezSolo=bush_1` matches it exactly like the
      // grove's kinds; the display name has a space.
      name: preset.file,
      mesh,
      card: cardGeometry(box, variants.length * 2, EZ_BUSH_PRESETS.length * 2),
      heightM: box.max.y,
      acrossM: Math.max(box.max.x - box.min.x, box.max.z - box.min.z),
      trisMesh: tris
    });
    leafByVariant.push(sprites[preset.leaf]!);
  }
  // The sprites are ours (loaded from the pack), so this loader frees them.
  return packBushAssets(variants, leafByVariant, bakeAtlas(renderer, variants, leafByVariant),
    leafByVariant);
}
