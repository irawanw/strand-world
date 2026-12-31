/* ptFieldTrees.ts - the map-wide forest's species: their layers, meshes and pictures.
 * Purpose: one forest of several species (config/habitat/woodMix.ts FIELD_TREES). Every form of every
 *   species is one layer of the shared far-picture array (one draw), and every species owns one near
 *   stand (its bark and leaf maps) over the same site records.
 * Inputs: PlantPtStandOpts; the site records [x, y, z, yaw, scale, species] x n.
 * Outputs: fieldLayers, growFieldTrees, assignLayers, arrayVariantsOf, speciesMaterials.
 * Invariants: layer order = FIELD_TREES order, forms in a row, so species k's layers are contiguous;
 *   every layer is grown at the stand's build height and the record scale carries the real size, so
 *   near model and far picture resize together. Record float 5 is read here and nowhere else.
 * How to change safely: a species is a FIELD_TREES row; pair ?ptMeshM=0 with 120 after a tint change. */
import { PT_SPECIES_PRESETS } from '../../catalog/trees';
import { FIELD_TREES } from '../../config/habitat/woodMix';
import { PT_OAK_VARIANTS_V1, ptOakVariantAt, ptOakVariantCount, ptOakVariantScale } from '../../config/ptOakVariants';
import { PT_OAK_WIND } from '../../config/ptWind';
import { buildPtAssets, type PtBuildResult, type PtLod, type PtWireMap } from './ptBuild';
import type { ArrayVariant } from './ptImpostorArray';
import { ptMaterials, type PtMaterials } from './ptMaterials';
import { groundRecipe, ptOakRecipe } from './ptRecipe';
import type { PlantPtStandOpts } from './ptStand';

/** Species k owns layers [first, first + forms). The first row is the stand's own tree. */
export interface SpeciesLayers { first: number; forms: number }

export function fieldLayers(): SpeciesLayers[] {
  let first = 0;
  return FIELD_TREES.map((t, k) => {
    const forms = k === 0 ? Math.min(t.forms, ptOakVariantCount()) : t.forms, row = { first, forms };
    first += forms;
    return row;
  });
}

/** Grow every layer (browser-cached), ahead of the ground plants; a species' forms share its first's maps. */
export function growFieldTrees(o: PlantPtStandOpts, capOf: (k: string) => number | undefined): Promise<PtBuildResult[]> {
  const jobs: Promise<PtBuildResult>[] = [];
  FIELD_TREES.forEach((t, k) => {
    const preset = PT_SPECIES_PRESETS[t.species as keyof typeof PT_SPECIES_PRESETS], { first, forms } = fieldLayers()[k]!;
    for (let v = 0; v < forms; v++) {
      const { scale: _s, ...form } = PT_OAK_VARIANTS_V1[v]!;
      const recipe = k === 0
        ? ptOakRecipe(o.seed, preset, o.heightM, { old: o.wp.get('ptLeafOld') === '1', leafScale: capOf('ptLeafS'),
          l1Keep: capOf('ptL1Keep'), variant: v, form })
        : { ...groundRecipe(o.seed + v * 101, preset, o.heightM, false, true), variant: v };
      jobs.push(v === 0 ? buildPtAssets(recipe, { cache: true, first: true })
        : buildPtAssets({ ...recipe, noMaps: true }, { cache: true, first: true, mapsFrom: jobs[first]! }));
    }
  });
  return Promise.all(jobs).then((built) => {
    fieldLayers().forEach(({ first }, k) => { // once per species: its forms share these maps
      const { leaf, bark } = FIELD_TREES[k]!, maps = built[first]!.maps;
      if (leaf) gradeMap(maps.leaf.albedo, leaf);
      if (bark) gradeMap(maps.bark.albedo, bark);
    });
    return built;
  });
}

/** Multiply an sRGB map by linear gains, in place (one 256-entry table per channel). */
function gradeMap(m: PtWireMap, gain: readonly [number, number, number]): void {
  const px = m.data, lut = gain.map((g) => Uint8Array.from({ length: 256 }, (_, v) => {
    const s = v / 255, l = g * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
    return Math.round(255 * Math.min(1, l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));
  }));
  for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) px[i + c] = lut[c]![px[i + c]!]!;
}

/** Each site's layer; multiplies the record's scale by the species' size (and the form's own). */
export function assignLayers(records: Float32Array, buildHeightM: number): Uint8Array {
  const rows = fieldLayers(), n = records.length / 6, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 6, k = records[o + 5]!, { first, forms } = rows[k]!;
    const v = ptOakVariantAt(records[o]!, records[o + 2]!, forms);
    out[i] = first + v;
    records[o + 4]! *= (FIELD_TREES[k]!.heightM / buildHeightM) * (k === 0 ? ptOakVariantScale(v) : 1);
  }
  return out;
}

/** The far pictures' inputs, one per layer. */
export function arrayVariantsOf(built: readonly PtBuildResult[], bakeLods: (b: PtBuildResult) => PtLod[]): ArrayVariant[] {
  const gains = FIELD_TREES.flatMap((t, k) => new Array<number>(fieldLayers()[k]!.forms).fill(t.farGain ?? 1));
  return built.map((b, layer) => ({ lods: bakeLods(b), maps: b.maps, leafGain: gains[layer] }));
}

/** One near material pair per species. */
export function speciesMaterials(built: readonly PtBuildResult[], heightM: number, branchWind: boolean): PtMaterials[] {
  return fieldLayers().map(({ first }) => {
    const b = built[first]!;
    const branch = branchWind && b.lods[0]!.wood.hasAttribute('bwind') ? PT_OAK_WIND : null;
    return ptMaterials(b.maps, heightM, { instanced: true, branch, canopy: true });
  });
}

export function logPlanted(sites: { count: number; ms: number }, built: readonly PtBuildResult[], layerOf: Uint8Array): void {
  const n = new Array<number>(built.length).fill(0);
  for (const l of layerOf) n[l]!++;
  const tris = built.map((b) => b.lods.map((l) => Math.round((l.woodTris + l.leafTris) / 1000)).join('/'));
  console.info(`[pt] stand planted: ${sites.count} habitat sites in ${sites.ms.toFixed(0)} ms, worker grow `
    + `${built.map((b) => b.ms.grow.toFixed(0)).join('/')} ms, tris ${tris.join(' ')}k, sites per layer ${n.join('/')}`);
}
