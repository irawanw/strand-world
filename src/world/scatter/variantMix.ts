/* variantMix.ts (KINDS_AT_SCALE K0) - which variants of a species a place plants, and which
 * one a given site gets.
 * Inputs: the ecotope's size mix (size class -> weight), the catalog's variant rows, the URL.
 * Outputs: plantedMix (the rows with their weights, catalog order), primaryOf, and variantAt (the
 *   weighted pick for one site from a uniform 0..1 site hash).
 * Invariants: a site's pick depends only on its own hash and the mix, so the world does not
 *   reshuffle when a row is added elsewhere; `?treeVariant=<id>`, `?size=<class>` or
 *   `?heightM=<m>` pin ONE variant for the whole run (a size seen alone, and the bake).
 * How to change safely: weights live in the ecotope; this file has no numbers of its own. */
import { variantsOf, variantFor, variantById, type VariantRow } from '../../catalog/props/variants';
import { OAK_SIZES, type OakSize } from '../../config/trees/profile';

export interface MixRow { row: VariantRow; weight: number }

function pinned(species: string, q: URLSearchParams): VariantRow | undefined {
  const byId = variantById(q.get('treeVariant') ?? '');
  if (byId) return byId;
  const size = q.get('size');
  if (size && size in OAK_SIZES) return variantFor(species, size as OakSize);
  const h = Number(q.get('heightM'));
  if (!(Number.isFinite(h) && h > 0)) return undefined;
  return variantsOf(species).reduce<VariantRow | undefined>((a, b) =>
    (!a || Math.abs(b.heightM - h) < Math.abs(a.heightM - h) ? b : a), undefined);
}

/** The rows a place plants with weight > 0, in CATALOG order: the site pick walks them in this
 *  order, so changing one weight never reshuffles which site gets which other row. */
export function plantedMix(species: string, sizeMix: Readonly<Partial<Record<OakSize, number>>>,
  q: URLSearchParams): MixRow[] {
  const pin = pinned(species, q);
  if (pin) return [{ row: pin, weight: 1 }];
  return variantsOf(species).map((row) => ({ row, weight: sizeMix[row.size] ?? 0 }))
    .filter((m) => m.weight > 0);
}

/** The primary row: the heaviest share (it carries the hero, the stand and the mesh pool). */
export function primaryOf(mix: readonly MixRow[]): VariantRow {
  return mix.reduce((a, b) => (b.weight > a.weight ? b : a)).row;
}

/** The variant for a site: cumulative weight over `mix` (the caller passes the rows it can
 *  actually draw - e.g. only those with a baked pack). */
export function variantAt(mix: readonly MixRow[], u: number): VariantRow {
  const total = mix.reduce((a, m) => a + m.weight, 0);
  let acc = 0;
  for (const m of mix) { acc += m.weight / total; if (u < acc) return m.row; }
  return mix[mix.length - 1]!.row;
}
