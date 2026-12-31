/* palmAssets.ts (V1c) - the two palm meshes and their frond sprite, built once at
 * boot and handed to the tree renderer's own material factory.
 *
 * Purpose: PLAN V1c has no ez-tree palm, so `palm.ts` generates the shape from
 * primitives. This file wraps the result in the SAME `TreeAssets` shape the tree
 * material and `cellStream` consume, so a palm costs the renderer one more species
 * and zero new shaders: `createTreeMaterials` builds a near and a far uniform bag
 * for it and NO impostor atlas (`atlas: null`), because a palm's silhouette IS its
 * fronds - an eight-view bake of a flat rosette collapses into a dark lump at the
 * exact distance it would be used, which is the failure the review saw on the
 * trees (V1b-fix). A palm therefore LODs to a cheaper copy of the same mesh.
 *
 * Inputs: nothing (the shapes are the constants in palm.ts).
 * Outputs: a `TreeAssets` with 2 variants, one species key 'palm', one frond
 *   texture, `atlas: null`, `views/cellPx: 0`.
 *
 * Invariants:
 * - Deterministic and synchronous: no texture fetch, no GPU pass, so there is
 *   nothing to await and nothing to race (the tree kind's async bake is what made
 *   `waitForImage` necessary; a CanvasTexture already has pixels).
 * - `billboard` holds the LOD1 MESH, not a quad. `cellStream` only asks a variant
 *   for "the far form"; which material that form draws with is the system's
 *   business (palmSystem picks `meshFar`).
 * - The species key must equal the one the density rule writes
 *   (world/scatter/palms.ts), because the instance record's model index is the
 *   variant index and the boot check in palmSystem compares them.
 *
 * How to change safely: add a shape to `PALM_SHAPES` in palm.ts and the buckets,
 * the draw count and the stats follow. Do not give palms an atlas here without
 * re-reading why the flat rosette fails. */
import { Color } from 'three';
import { PALM_SHAPES, buildPalm, frondTexture } from './palm';
import type { TreeAssets, TreeVariant } from './treeAssets';

/** The species key of this kind; `TreeVariant.species` is an open string precisely
 * so a kind like this can exist beside the three grove species. */
export const PALM_SPECIES = 'palm';

/** Build both palms (near + far) and the shared frond sprite. */
export function loadPalmAssets(): TreeAssets {
  const frond = frondTexture();
  const variants: TreeVariant[] = PALM_SHAPES.map((s) => {
    const near = buildPalm(s, 0);
    const far = buildPalm(s, 1);
    return {
      name: s.name,
      species: PALM_SPECIES,
      mesh: near.mesh,
      billboard: far.mesh,
      heightM: near.heightM,
      acrossM: near.acrossM,
      trisMesh: near.tris,
      // the palms never run the tree3d path; the slot exists on TreeVariant
      leafMean: new Color(0, 0, 0)
    };
  });
  const trisMesh = variants.reduce((a, v) => a + v.trisMesh, 0);
  return {
    species: [PALM_SPECIES],
    variants,
    leaves: { [PALM_SPECIES]: frond },
    atlas: null,
    views: 0,
    cellPx: 0,
    trisMesh,
    dispose() {
      for (const v of variants) {
        v.mesh.dispose();
        v.billboard.dispose();
      }
      frond.dispose();
    }
  };
}
