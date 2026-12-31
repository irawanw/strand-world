/* ptStandVariants.ts - plantPtStand's tree-variant helpers (user 12-29 oak variants).
 * Purpose: grow the variant chain (cached, maps from variant 0), pick + resize each site's
 *   variant, build the impostor field's K2 layer set, and probe the merged-draw feature.
 * Inputs: PlantPtStandOpts, the oakSites records [x, y, z, yaw, scale, _] x n.
 * Outputs: growOakVariants, assignVariants, variantLayers, hasIndirectFirstInstance.
 * Invariants: assignVariants runs BEFORE the pool and the field read the records (both use
 *   records[i*6+4] as the tree's scale, so mesh and impostor resize together).
 * How to change safely: variant rows live in config/ptOakVariants.ts; keep ptOakVariantAt the
 *   one picker of both the pool and the field. */
import { PT_SPECIES_PRESETS } from '../../catalog/trees';
import { type PtOakForm, PT_OAK_VARIANTS_V1, ptOakVariantAt, ptOakVariantScale } from '../../config/ptOakVariants';
import type { FieldMountOpts } from '../../render/scatter/fieldForestSetup';
import { buildPtAssets } from './ptBuild';
import type { PtImpostorArrayResult } from './ptImpostorArray';
import { ptOakRecipe } from './ptRecipe';
import type { PlantPtStandOpts } from './ptStand';

/** Each site's variant (position hash); multiplies the site's scale by the variant's size. */
export function assignVariants(records: Float32Array, nVar: number): Uint8Array {
  const n = records.length / 6, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const v = ptOakVariantAt(records[i * 6]!, records[i * 6 + 2]!, nVar);
    out[i] = v;
    records[i * 6 + 4]! *= ptOakVariantScale(v);
  }
  return out;
}

/** user 12-29 oak variants: the field's K2 layer set (layer v = variant v, one draw). Every layer
 *  takes layer 0's crown radius, so the K3 footprint thinning drops no site (the variants share
 *  the site grid; only their form differs) and the culler's crown margin stays the oak's. */
export async function variantLayers(b: PtImpostorArrayResult, o: PlantPtStandOpts, n: number):
  Promise<FieldMountOpts['layers']> {
  const { impostorRadius } = await import('../../render/veg/pack/impostorRaster');
  const r = impostorRadius(b.packs[0]!) * (o.heightM / o.buildM);
  return { packs: b.packs, arrays: b.arrays, treeScales: b.packs.map(() => o.heightM / o.buildM),
    pick: (x, z) => ptOakVariantAt(x, z, n), poolLayer: 0, crownR: b.packs.map(() => r) };
}

/** The TreeGen knobs of a variant row (`scale` resizes the site record instead). */
function treeGenForm(f: PtOakForm): PtOakForm {
  const { scale: _s, ...gen } = f;
  return gen;
}

/** user 12-29: nVar oak variants (config/ptOakVariants.ts), grown ahead of the ground plants; variant 0
 *  grows the shared maps, the others skip them; every grow is browser-cached (ptGrowCache). */
export function growOakVariants(o: PlantPtStandOpts, nVar: number, capOf: (k: string) => number | undefined) {
  const recipes = PT_OAK_VARIANTS_V1.slice(0, nVar).map((form, variant) => ptOakRecipe(o.seed,
    PT_SPECIES_PRESETS.englishOak, o.heightM, { old: o.wp.get('ptLeafOld') === '1', leafScale: capOf('ptLeafS'),
      l1Keep: capOf('ptL1Keep'), variant, form: treeGenForm(form) }));
  const b0 = buildPtAssets(recipes[0]!, { cache: nVar > 1, first: true });
  const builtP = Promise.all([b0, ...recipes.slice(1).map((r) => buildPtAssets({ ...r, noMaps: true },
    { cache: true, first: true, mapsFrom: b0 }))]);
  return { recipe: recipes[0]!, builtP };
}

/** WebGPU device has 'indirect-first-instance' (three requests every adapter feature). */
export function hasIndirectFirstInstance(r: unknown): boolean {
  const d = (r as { backend?: { device?: { features?: { has(f: string): boolean } } } }).backend?.device;
  return d?.features?.has('indirect-first-instance') === true;
}

