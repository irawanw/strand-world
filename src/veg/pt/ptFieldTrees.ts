/* ptFieldTrees.ts - the map-wide forest's species: their layers, meshes and pictures.
 * Purpose: one forest of several species (the habitat's `trees`, config/habitat/regions.ts). Every form of every
 *   species is one layer of the shared far-picture array (one draw), and every species owns one near
 *   stand (its bark and leaf maps) over the same site records.
 * Inputs: PlantPtStandOpts; the site records [x, y, z, yaw, scale, species] x n.
 * Outputs: fieldLayers, growFieldTrees, arrayVariantsOf, speciesMaterials.
 * Invariants: layer order = the tree list's order, forms in a row, so species k's layers are contiguous;
 *   every layer is grown at the stand's build height and the record scale carries the real size, so
 *   near model and far picture resize together.
 * How to change safely: a species is a row of the habitat's list; pair ?ptMeshM=0 with 120 after a tint change. */
import { PT_SPECIES_PRESETS } from '../../catalog/trees';
import type { FieldTree } from '../../config/habitat/woodMix';
import { PT_OAK_VARIANTS_V1, ptOakVariantCount } from '../../config/ptOakVariants';
import { PT_OAK_WIND } from '../../config/ptWind';
import type { ForestField } from '../../render/scatter/forestField';
import type { SpeciesLayers } from '../../world/scatter/treeLayers';
import { buildPtAssets, type PtBuildResult, type PtLod, type PtWireMap, type PtWireMaps } from './ptBuild';
import type { ArrayVariant } from './ptImpostorArray';
import { ptMaterials, type PtMaterials } from './ptMaterials';
import { groundRecipe, ptOakRecipe } from './ptRecipe';
import type { PlantPtStandOpts } from './ptStand';

type Trees = readonly FieldTree[];
export function fieldLayers(trees: Trees): SpeciesLayers[] {
  let first = 0;
  return trees.map((t) => {
    const own = t.ownForms === true, forms = own ? Math.min(t.forms, ptOakVariantCount()) : t.forms;
    const row = { first, forms, heightM: t.heightM, own };
    first += forms;
    return row;
  });
}

/** Grow every layer (browser-cached), ahead of the ground plants; a species' forms share its first's maps. */
export function growFieldTrees(trees: Trees, o: PlantPtStandOpts, capOf: (k: string) => number | undefined): Promise<PtBuildResult[]> {
  const jobs: Promise<PtBuildResult>[] = [];
  const rows = fieldLayers(trees);
  trees.forEach((t, k) => {
    const preset = PT_SPECIES_PRESETS[t.species as keyof typeof PT_SPECIES_PRESETS], { first, forms } = rows[k]!;
    for (let v = 0; v < forms; v++) {
      const { scale: _s, ...form } = PT_OAK_VARIANTS_V1[v]!;
      const recipe = t.ownForms
        ? ptOakRecipe(o.seed, preset, o.heightM, { old: o.wp.get('ptLeafOld') === '1', leafScale: capOf('ptLeafS'),
          l1Keep: capOf('ptL1Keep'), variant: v, form })
        : { ...groundRecipe(o.seed + v * 101, preset, o.heightM, false, true), variant: v, ...(t.leafM && { leaf: { leafSize: t.leafM } }) };
      jobs.push(v === 0 ? buildPtAssets(recipe, { cache: true, first: true })
        : buildPtAssets({ ...recipe, noMaps: true }, { cache: true, first: true, mapsFrom: jobs[first]! }));
    }
  });
  return Promise.all(jobs).then((built) => {
    rows.forEach(({ first, forms }, k) => { // once per species: its forms share these maps
      const maps = gradedMaps(built[first]!.maps, trees[k]!);
      for (let v = first; v < first + forms; v++) built[v] = { ...built[v]!, maps };
    });
    return built;
  });
}

type Gain = readonly [number, number, number];
/** A species' maps in its own colours. The grown maps stay as they came: the browser cache saves them later. */
export function gradedMaps(maps: PtWireMaps, t: { readonly leaf?: Gain | undefined; readonly bark?: Gain | undefined }): PtWireMaps {
  const own = { ...maps };
  if (t.leaf) own.leaf = { ...maps.leaf, albedo: graded(maps.leaf.albedo, t.leaf) };
  if (t.bark) own.bark = { ...maps.bark, albedo: graded(maps.bark.albedo, t.bark) };
  return own;
}
/** An sRGB map times linear gains, as a new map (one 256-entry table per channel). */
function graded(m: PtWireMap, gain: Gain): PtWireMap {
  const px = m.data.slice(), lut = gain.map((g) => Uint8Array.from({ length: 256 }, (_, v) => {
    const s = v / 255, l = g * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
    return Math.round(255 * Math.min(1, l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));
  }));
  for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) px[i + c] = lut[c]![px[i + c]!]!;
  return { ...m, data: px };
}

/** The far pictures' inputs, one per layer. */
export function arrayVariantsOf(trees: Trees, built: readonly PtBuildResult[], bakeLods: (b: PtBuildResult) => PtLod[]): ArrayVariant[] {
  const rows = fieldLayers(trees), gains = trees.flatMap((t, k) => new Array<number>(rows[k]!.forms).fill(t.farGain ?? 1));
  return built.map((b, layer) => ({ lods: bakeLods(b), maps: b.maps, leafGain: gains[layer] }));
}

/** One near material pair per species. */
export function speciesMaterials(trees: Trees, built: readonly PtBuildResult[], heightM: number, branchWind: boolean): PtMaterials[] {
  return fieldLayers(trees).map(({ first }) => {
    const b = built[first]!;
    const branch = branchWind && b.lods[0]!.wood.hasAttribute('bwind') ? PT_OAK_WIND : null;
    return ptMaterials(b.maps, heightM, { placed: true, branch, canopy: true });
  });
}

export function logPlanted(field: ForestField, built: readonly PtBuildResult[]): void {
  const n = new Array<number>(built.length).fill(0);
  for (const b of field.list()) for (let id = b.from; id < b.from + b.n; id++) n[field.layer[id]!]!++;
  const tris = built.map((b) => b.lods.map((l) => Math.round((l.woodTris + l.leafTris) / 1000)).join('/'));
  console.info(`[pt] worker grow ${built.map((b) => b.ms.grow.toFixed(0)).join('/')} ms, tris ${tris.join(' ')}k, trees per layer ${n.join('/')}`);
}
