/* treeLayers.ts - which picture layer (species + form) a tree site draws, and its size.
 * Purpose: shared by the site worker and the page. Inputs: site records [x, y, z, yaw, size, species] x n, the
 *   layer rows (veg/pt/ptFieldTrees.ts fieldLayers). Outputs: assignLayers.
 * Invariants: the form comes from the site's position alone. Record float 5 is read here and nowhere else.
 * How to change safely: a species is a row of the habitat's tree list. */
import { ptOakVariantAt, ptOakVariantScale } from '../../config/ptOakVariants';

/** Species k owns layers [first, first + forms) and grows to heightM; `own`: its forms are the stand tree's, sizes too. */
export interface SpeciesLayers { first: number; forms: number; heightM: number; own: boolean }

/** Each site's layer; multiplies the record's size by the species' (and the form's own). */
export function assignLayers(records: Float32Array, buildHeightM: number, rows: readonly SpeciesLayers[]): Uint8Array {
  const n = records.length / 6, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 6, k = records[o + 5]!, { first, forms, heightM, own } = rows[k]!;
    const v = ptOakVariantAt(records[o]!, records[o + 2]!, forms);
    out[i] = first + v;
    records[o + 4]! *= (heightM / buildHeightM) * (own ? ptOakVariantScale(v) : 1);
  }
  return out;
}
