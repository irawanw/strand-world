/* farPack.ts - HAB H2a: one shared, cached load per (root, variant) of a far pack.
 * Inputs: pack root URL. Outputs: the SAME LoadedPack for the stand and the field draws,
 * so the proxy frame / bc offset / atlas cannot drift between the two. Invariants: inert
 * until a caller asks; one promise per root; no three.js scene changes here. */
import { loadManifestKind, loadPack, type LoadedPack } from './packLoader';

const cache = new Map<string, Promise<LoadedPack>>();

/** `variant` is a catalog variant row's baked pack index (catalog/props/variants.ts). */
export function loadFarPack(root: string, variant: number): Promise<LoadedPack> {
  const key = `${root}#${variant}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => loadPack(root, await loadManifestKind(root), variant))();
    cache.set(key, p);
  }
  return p;
}
