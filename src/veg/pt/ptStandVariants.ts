/* ptStandVariants.ts - plantPtStand's helpers for the shared far-picture field.
 * Purpose: the K2 layer set of the map-wide forest, and the probe of the merged-draw feature.
 * Inputs: the baked picture array, PlantPtStandOpts, the layer of every site record.
 * Outputs: variantLayers, hasIndirectFirstInstance.
 * Invariants: the layers come from ptFieldTrees.assignLayers, the same array the near pools use.
 * How to change safely: species and forms live in ptFieldTrees.ts / config/habitat/woodMix.ts. */
import type { FieldMountOpts } from '../../render/scatter/fieldForestSetup';
import type { PtImpostorArrayResult } from './ptImpostorArray';
import type { PlantPtStandOpts } from './ptStand';

/** user 12-29 oak variants: the field's K2 layer set (layer v = variant v, one draw). Every layer
 *  takes layer 0's crown radius, so the K3 footprint thinning drops no site (the variants share
 *  the site grid; only their form differs) and the culler's crown margin stays the oak's. */
export async function variantLayers(b: PtImpostorArrayResult, o: PlantPtStandOpts, layerOf: Uint8Array):
  Promise<FieldMountOpts['layers']> {
  const { impostorRadius } = await import('../../render/veg/pack/impostorRaster');
  const r = impostorRadius(b.packs[0]!) * (o.heightM / o.buildM);
  return { packs: b.packs, arrays: b.arrays, treeScales: b.packs.map(() => o.heightM / o.buildM),
    pick: () => 0, layerOf, poolLayer: 0, crownR: b.packs.map(() => r) };
}

/** WebGPU device has 'indirect-first-instance' (three requests every adapter feature). */
export function hasIndirectFirstInstance(r: unknown): boolean {
  const d = (r as { backend?: { device?: { features?: { has(f: string): boolean } } } }).backend?.device;
  return d?.features?.has('indirect-first-instance') === true;
}

