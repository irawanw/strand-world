/* vegGroundRig.ts - the ground-sampling uniforms every scatter shader shares.
 *
 * Purpose: trees, palms, shrubs and rocks all read the GROUND's own colour and
 * LOD state so a plant wears the soil it roots in and follows the same cut
 * blend as the terrain under it. treeMaterial.ts and bushMaterial.ts each
 * carried a byte-identical copy of these six uniforms (R7 follow-up,
 * docs/REFACTOR_HANDOFF.md 4); this is the single factory.
 * Inputs: none - every value comes from config (SPLAT_V1.render, GRASS_V1,
 * CUTS_UNIFORM), so a GUI change is picked up at the next material creation.
 * Outputs: a fresh uniform object per call. Materials of DIFFERENT kinds must
 * not share one object: each system syncs uCamXZ on its own update tick, and
 * a shared object would couple their frame order.
 * Invariants: the field names are the shader uniform names in
 * shaders/lib/macro.glsl and lib/ground.glsl - renaming one here without the
 * GLSL twin silently stops the sync (three warns, never throws).
 * How to change safely: add the uniform to the factory AND both shaders that
 * declare it; `npx vitest run src/render/materials/shaderUniforms.test.ts`
 * catches a uniform nobody sets. */
import * as THREE from 'three';
import { GRASS_V1 } from '../../config/grass';
import { SPLAT_V1 } from '../../config/splat';
import { CUTS_UNIFORM } from '../terrain/cutsUniform';
import { uMacroBakeM, uMacroTex, uMacroTexCfg } from '../materials/macroTexture';

/** The nine uniforms the veg shaders share; the per-kind rigs extend this. */
export interface VegGroundRig {
  /** This frame's camera world XZ: the terrain's own cut-blend input, so a plant
   * and the ground under it agree on the LOD cut. */
  uCamXZ: { value: THREE.Vector2 };
  uCuts: { value: THREE.Vector4 };
  /** lib/macro.glsl owns these three: the ground's own colour field, so a crown
   * wears the soil it roots in (the same SPLAT_V1.render rows the ground uses). */
  uHexA: { value: THREE.Vector3 };
  uMacro: { value: THREE.Vector3 };
  uDryRamp: { value: THREE.Vector2 };
  /** Boot bake of the macro field (macroTexture.ts singletons, shared by
   * identity): the crown vertex samples it once the bake exists. */
  uMacroTex: { value: THREE.Texture };
  uMacroTexCfg: { value: THREE.Vector2 };
  uMacroBakeM: { value: number };
  uStraw: { value: THREE.Color };
}

export function createVegGroundRig(): VegGroundRig {
  const r = SPLAT_V1.render;
  return {
    uCamXZ: { value: new THREE.Vector2() },
    uHexA: { value: new THREE.Vector3(r.hexRotStrength, r.hexCellTiles, r.hexWeightExp) },
    uCuts: { value: CUTS_UNIFORM },
    uMacro: { value: new THREE.Vector3(r.macroSwing, r.macroPeriodM, r.macroPeriod2M) },
    uDryRamp: { value: new THREE.Vector2(...GRASS_V1.dryRamp) },
    uStraw: { value: new THREE.Color(...GRASS_V1.grass.strawColour) },
    uMacroTex,
    uMacroTexCfg,
    uMacroBakeM
  };
}

/** One veg ShaderMaterial: DoubleSide (the cards and quads are single-sided
 * planes with two faces of interest), the merged uniform bag, and the cast
 * three needs because our uniform interfaces are narrower than its record.
 * `base` is `{ ...U, ...shared }` built once per kind - the SAME `{value}`
 * objects across programs, so one system tick writes every LOD. */
export function makeVegMaterial(
  name: string,
  vertexShader: string,
  fragmentShader: string,
  base: Record<string, unknown>,
  extra: Record<string, unknown> = {},
  defines?: Record<string, string>
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name,
    vertexShader,
    fragmentShader,
    ...(defines ? { defines } : {}),
    side: THREE.DoubleSide,
    uniforms: { ...base, ...extra } as unknown as Record<string, THREE.IUniform>
  });
}
