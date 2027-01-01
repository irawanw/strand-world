/* treeFar.ts (P2a `?tree3d=1`) - the two per-variant extras the far path needs
 * that the shipped boot never pays for: the mean leaf colour (the fragment's
 * contrast-correction target) and the simplified-bark geometry. Both run in
 * `loadTreeAssets` only when the flag is on.
 *
 * Inputs: built variants (ranked, `tree3d` slot set by treeAssets) and their
 * leaf sprites. Outputs: `variant.leafMean` + `variant.tree3d.farMesh`.
 *
 * Invariant: `farMesh` SHARES every attribute BufferAttribute with the ranked
 * mesh (one GPU buffer per attribute for all three buckets) and differs only
 * in its index - [simplified bark][mark][far leaf prefix].
 * How to change safely: the meshoptimizer import stays a dynamic `await
 * import()` inside `attachFarMeshes` so the wasm chunk never enters the boot
 * bundle; the simplifier call shape mirrors tools/lib/modelBuild.mjs. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import { TREE3D_V1 } from '../../lod/tree3d';
import { buildFarMesh } from './treeRank';
import type { TreeVariant } from './treeAssets';

/* sRGB byte -> linear (the shader's own fetch space: the leaf texture uploads as
 * SRGB8_ALPHA8). A 256-entry LUT because this runs over every sprite texel. */
const SRGB_TO_LINEAR = new Float32Array(256).map((_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
});

/** Split one leaf sprite into its mean colour over the pixels the cutout keeps:
 * the tree3d contrast-correction target (Cook et al.'s aggregate colour, the
 * user's "less contrast"). Drawn through a canvas because a sprite that needed
 * no gain is still an <img> with no readable pixels.
 * P2c (brief hint 1): the mean must live in the SAME transform as the albedo it
 * replaces - the shader's leaf albedo is `cutoutColour(leaf.rgb, leaf.a)`, so
 * the average runs over the UN-MULTIPLIED texels (rgb / max(a, CUTOUT_FLOOR)),
 * linearised per texel, over the pixels the crisp-range cut keeps (a >= 0.5).
 * The old raw-texel mean averaged the edge texels at `albedo x a` - a darker,
 * less saturated space than the colour it mixed toward. */
export function meanLeafColour(tex: THREE.Texture): THREE.Color {
  const img = tex.image as HTMLImageElement | HTMLCanvasElement;
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error(`${tex.name}: 2d context unavailable`);
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, canvas.width, canvas.height).data;
  let r = 0;
  let gc = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]! / 255;
    if (a < 0.5) continue; // the crisp-range cut keeps a >= 0.5 (lib/cutout.glsl)
    const inv = 1 / Math.max(a, 0.1); // cutoutColour's divide, CUTOUT_FLOOR 0.10
    r += SRGB_TO_LINEAR[d[i]!]! * inv;
    gc += SRGB_TO_LINEAR[d[i + 1]!]! * inv;
    b += SRGB_TO_LINEAR[d[i + 2]!]! * inv;
    n++;
  }
  if (n === 0) return new THREE.Color(0, 0, 0);
  return new THREE.Color().setRGB(r / n, gc / n, b / n, THREE.LinearSRGBColorSpace);
}

/** `?tree3d=1`: the second index buffer per variant (simplified bark + the
 * leaf tail up to `capMid`) sharing the ranked mesh's attributes. P2c step 2:
 * the BUILD frac is capMid, not capFar - the mid bucket draws the WHOLE far
 * index (simplified bark + 35 % leaves) and the far bucket a drawRange prefix
 * of it (12 % leaves), so one extra index buffer serves both cheap-bark buckets.
 * meshoptimizer's wasm is embedded base64 and only fetched on this path - the
 * shipped boot never pays for it. A simplifier that refuses falls back to the
 * full bark (buildFarMesh). */
export async function attachFarMeshes(variants: TreeVariant[]): Promise<void> {
  const { MeshoptSimplifier } = await import('meshoptimizer/simplifier');
  await MeshoptSimplifier.ready;
  for (const v of variants) {
    const t = v.tree3d;
    if (!t) continue;
    const built = buildFarMesh(
      v.mesh, t.ranked, MeshoptSimplifier,
      TREE3D_V1.capMid, TREE3D_V1.barkTargetFrac, TREE3D_V1.barkErrorM,
      TREE3D_V1.barkSliverM,
      (new URLSearchParams(pageSearch()).get('t3hide') ?? '').includes('mark')
    );
    t.farMesh = built.geo;
    t.farBarkTris = built.farBarkTris;
  }
}
