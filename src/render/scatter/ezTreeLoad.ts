/* ezTreeLoad.ts (SC1-S3b) - one home for "grow an ez-tree Tree from a catalog row".
 *
 * Both grove loaders (the trees in `ezTreeAssets.ts`, the shrubs in `bushEzAssets.ts`)
 * need the same three steps, and the third one is easy to get wrong on its own: a
 * catalog row's preset is loaded VERBATIM, and only when the row asks for a SECOND seed
 * does the loader set ez-tree's own `options.seed` and regenerate - because
 * `createGeometry` reuses the skeleton `loadPreset` already generated, so a seed set
 * without `generate()` silently changes nothing. Keeping it in one function is also what
 * `structure_check`'s duplicate-block rule insisted on.
 *
 * The `Tree` class is passed in, not imported: both callers already hold the dynamic
 * `await import('../../../vendor/ez-tree/ez-tree.es.js')` (the vendored bundle is
 * browser-loaded and must not enter the Node-testable half), and this file stays pure
 * enough to test in Node with a stand-in.
 *
 * How to change safely: nothing else in `options` may be touched here - the preset is the
 * library's, and a shape edit belongs in a step with shots, not in a loader. */
import type * as THREE from 'three';
import type { EzPreset } from '../../config/ezTreeKinds';

/** A configured v2 Tree, structurally: enough to read its two geometries and to generate
 * LOD copies from one skeleton. The vendored lib's own type is used in the browser; this
 * minimal shape keeps the pure core testable in Node. */
export interface EzTreeLike {
  loadPreset(name: string): void;
  /** ez-tree's own determinism knob (SC1-S3): a catalog row may ask for a SECOND seed of
   * a shipped preset. It is set here and the skeleton regenerated - nothing else in
   * `options` is touched, so the preset is still applied verbatim. */
  options: { seed: number };
  generate(): void;
  createGeometry(detail?: Record<string, number>): {
    branches: THREE.BufferGeometry;
    leaves: THREE.BufferGeometry;
  };
  branchesMesh: THREE.Mesh;
  leavesMesh: THREE.Mesh;
}

/** The two loaders' shared first step: a loaded (and, if the row asks, re-seeded) Tree. */
export function treeFromPreset(treeClass: new () => EzTreeLike, preset: EzPreset): EzTreeLike {
  const tree = new treeClass();
  tree.loadPreset(preset.load);
  if (preset.seed !== undefined) {
    tree.options.seed = preset.seed;
    tree.generate();
  }
  return tree;
}
