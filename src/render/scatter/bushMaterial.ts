/* bushMaterial.ts (V1a) - the two shrub programs, one uniform bag.
 * Purpose: the mesh inside R and the two-quad card past R must shade a shrub
 * IDENTICALLY, or the LOD switch pops in colour as well as in shape. So both
 * materials spread the same `{ ...U, ...shared }` uniform objects (the same
 * `{value}` instances) and differ only in where the albedo comes from: the leaf
 * texture plus bark for the mesh (`aPart`), the baked atlas for the card.
 * Inputs: the built `BushAssets`, the shared `U` (render/light.ts writes it each
 * frame), plus the shared veg ground rig (vegGroundRig.ts): the ground colour
 * field, dry ramp, straw and the cut-blend bands.
 * Outputs: `mesh`/`card` materials, the live `u` the bush system writes each frame,
 * and `setFades`, which is the LOD crossfade contract in one call.
 * Invariants:
 * - uniform names match shaders/bush.*.glsl exactly; `CARD` is a compile-time
 *   define, so the card program carries no leaf fetch and no `aPart` attribute.
 * - the straw colour is the GRASS config's, not a new number: a dry shrub and the
 *   dry sward around it are the same dead plant (config/grass.ts `strawColour`).
 * - the fades are a PAIR of bands: the mesh dissolves out over
 *   [lodM, lodM + lodBandM] while the card fades IN over the same band, and the card
 *   dissolves out again over the last `drawBandM` before `drawM`. At any distance
 *   exactly one form is at full strength and neither switches on a hard line.
 * How to change safely: a new shared knob goes in `shared` below (built once);
 * anything per-program goes in the literal at its construction. */
import * as THREE from 'three';
import { resolveGlsl } from '../shared/glslIncludes';
import { U } from '../shared/uniforms';
import { SCATTER_V1 } from '../../config/scatter';
import { createVegGroundRig, makeVegMaterial, type VegGroundRig } from './vegGroundRig';
import { BUSH_BARK, type BushAssets } from './bushAssets';
import vertSrc from '../../shaders/bush.vert.glsl?raw';
import fragSrc from '../../shaders/bush.frag.glsl?raw';
import { fadeBandM, farFadeLo, makeFadeUniforms } from '../shared/vegFade';

/** The uniforms both programs share (one object, two materials). */
export interface BushShared extends VegGroundRig {
  /** x = lean m per m/s at 1 m up, y = flutter rate 1/s. */
  uSway: { value: THREE.Vector2 };
  uDryMix: { value: number };
}

export interface BushMaterialSet {
  /** The generated shrub: twigs flat-barked, leaves alpha-cutout cards.
   * TE1: one material PER VARIANT, because the ez-tree v2 shrubs each wear their
   * preset's OWN leaf sprite (bush_1 ash, bush_2 aspen, bush_3 pine). The shrub
   * draws are already per (variant, form), so this adds no draw call and no second
   * program - same source, same defines, three uniform bags. */
  meshByVariant: readonly THREE.ShaderMaterial[];
  /** `meshByVariant[0]`, for a caller that does not care which shrub it means
   * (the shadow-caster registration and the fades walk the array itself). */
  mesh: THREE.ShaderMaterial;
  /** The two-quad cross with the baked albedo/coverage atlas. */
  card: THREE.ShaderMaterial;
  u: BushShared;
  /** The distance bands, in metres: the mesh fades out where the card fades in, and
   * the card dissolves over the last `drawBandM` before `drawM`. Two widths because
   * the bands price differently - the LOD band draws BOTH forms at once, the draw
   * band only thins one - so the shrub's 20 m hand-over does not have to share a
   * width with its 60 m draw-edge dissolve. */
  setFades(lodM: number, lodBandM: number, drawM: number, drawBandM: number): void;
  dispose(): void;
}

export function createBushMaterials(assets: BushAssets): BushMaterialSet {
  // Resolved HERE, not at module scope: a typo in an `#include` or an unregistered
  // chunk must fail the shrubs alone (bushSystem awaits this call and reports the
  // reason), never the whole app at import time - which is how the first V1a build
  // lost every pose.
  const vert = resolveGlsl(vertSrc);
  const frag = resolveGlsl(fragSrc);
  const shared: BushShared = {
    ...createVegGroundRig(),
    uSway: { value: new THREE.Vector2(SCATTER_V1.bushSwayMps, SCATTER_V1.bushSwayRate) },
    uDryMix: { value: SCATTER_V1.bushDryMix },
  };
  const fades = makeFadeUniforms;
  const base = { ...U, ...shared };
  // One bag per variant: the shared slots are the SAME `{value}` objects (three
  // writes them once per frame), only `uLeaf` differs. A v1 boot hands back one
  // sprite repeated, so it gets three bags that bind the same texture - the same
  // pixels it drew before TE1.
  const meshByVariant = assets.leafByVariant.map((leaf, i) => makeVegMaterial(`bush.mesh${i}`, vert, frag, base, {
    ...fades(),
    uLeaf: { value: leaf },
    uBark: { value: BUSH_BARK }
  }));
  const mesh = meshByVariant[0]!;
  const card = makeVegMaterial('bush.card', vert, frag, base, { ...fades(), uAtlas: { value: assets.atlas } }, { CARD: '' });
  return {
    meshByVariant,
    mesh,
    card,
    u: shared,
    setFades(lodM, lodBandM, drawM, drawBandM) {
      const lod = fadeBandM(lodBandM);
      const edge = fadeBandM(drawBandM);
      // Each bag owns its own uFade objects (they are per-material uniforms), so
      // every variant's mesh gets the band - a shrub that kept an old fade would
      // dissolve out of step with its neighbours.
      for (const m of meshByVariant) m.uniforms.uFade!.value.set(lodM, lod);
      card.uniforms.uFadeIn!.value.set(lodM, lod);
      card.uniforms.uFade!.value.set(farFadeLo(lodM, drawM, edge), edge);
    },
    dispose() {
      for (const m of meshByVariant) m.dispose();
      card.dispose();
    }
  };
}

/** Copy this frame's GUI look into the shared slots: the shrub's wind and straw
 * are live knobs, and both programs read the same objects. */
export function syncBushLook(u: BushShared): void {
  u.uSway.value.set(SCATTER_V1.bushSwayMps, SCATTER_V1.bushSwayRate);
  u.uDryMix.value = SCATTER_V1.bushDryMix;
}
