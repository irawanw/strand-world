/* macroTexture.ts - the L2.3 boot bake of the macro colour field.
 *
 * Purpose: groundMacro() costs 8 gNoise (= 32 hash22) per call. The ground
 * fragment pays it per pixel and every grass/veg/forb VERTEX pays it per
 * instance; the stage matrix measured the ground side at 0.4-0.6 ms beyond the
 * near band (l24a). This file renders the exact same GLSL once at boot into an
 * RGBA8 texture (worldSizeM across macroBakePx pixels) and the consumers sample
 * it: macro.glsl's groundMacro (vertices) and groundMacroView (ground past
 * macroBakeM metres). The near ground field and the shore keep computing, so
 * the near band stays byte-identical and the vista pays a texel fetch.
 * Inputs: the WebGLRenderer (before any material is drawn), SPLAT_V1.render.
 * Outputs: the three singleton uniforms every bag spreads - uMacroTex,
 * uMacroTexCfg, uMacroBakeM. Identity sharing: one write on bake updates all
 * materials, no per-material plumbing.
 * Invariants:
 * - The bake is the ONLY writer and runs groundMacroCalc, so ground and blades
 *   still read the same field (the lib/macro.glsl invariant survives).
 * - uMacroBakeM is 0 until a bake succeeds: every consumer then computes, the
 *   pre-L2.3 byte-identical path. `?macro=0` skips the bake; the WebGPU
 *   (TSL) backend never bakes and always computes.
 * - The field is coordinate-only (hash22 is seed-free), so the bake is
 *   deterministic; RGBA8 quantizes each channel to ~0.4 %, which the golden
 *   gate sees as a far-vista strip only (user_g5 3.97 % changed, mean 0.53/255;
 *   the far-field trade the bake exists to make - USER ACCEPTED 11-05).
 * How to change safely: the encoding is mirrored in macro.glsl
 * (groundMacroBaked) and macroBake.frag.glsl - change all three together.
 * disposeMacroBake() exists for tests/hot-reload; bake again after it. */
import * as THREE from 'three';
import { SPLAT_V1 } from '../../config/splat';
import { LOD_V1 } from '../../config/terrain';
import { bakeFieldQuad, bakeTarget, createBakeSession } from '../scatter/bakeSession';
import { resolveGlsl } from '../shared/glslIncludes';
import fragSrc from '../../shaders/macroBake.frag.glsl?raw';
import vertSrc from '../../shaders/macroBake.vert.glsl?raw';

/** 1x1 "field = 0" stand-in until the bake lands, so an unbaked sample is
 * defined (and obviously flat in a debug view) instead of unit-0 garbage. */
function neutralTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat);
  // Linear (a 1x1 samples the same either way): three's WGSL builder treats Nearest/Nearest as unfilterable and
  // takes a textureLoad + cached textureDimensions path whose var leaked across grass materials/stages.
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** lib/macro.glsl: baked field texture, world->uv map, switch distance (m;
 * 0 = bake off, compute everywhere). Shared BY REFERENCE into every bag. */
export const uMacroTex: { value: THREE.Texture } = { value: neutralTexture() };
export const uMacroTexCfg: { value: THREE.Vector2 } = { value: new THREE.Vector2(1 / LOD_V1.worldSizeM, 0.5) };
export const uMacroBakeM: { value: number } = { value: 0 };

let fieldTarget: THREE.WebGLRenderTarget | null = null;

/** Render the field once. Call AFTER the renderer exists and BEFORE the first
 * frame; idempotent (a second call is a no-op while a bake is alive). */
export function bakeMacroField(renderer: THREE.WebGLRenderer): void {
  const r = SPLAT_V1.render;
  const px = r.macroBakePx;
  if (px <= 0 || fieldTarget !== null) return;
  const world = LOD_V1.worldSizeM;
  const rt = bakeTarget(px);
  const mat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uMacro: { value: new THREE.Vector3(r.macroSwing, r.macroPeriodM, r.macroPeriod2M) },
      uMacroBake: { value: new THREE.Vector2(world / px, world / 2) }
    },
    vertexShader: resolveGlsl(vertSrc),
    fragmentShader: resolveGlsl(fragSrc)
  });
  const quad = bakeFieldQuad(mat);
  // the session restores target/viewport/clear and disposes `mat` on end()
  const session = createBakeSession(renderer, rt, mat);
  session.fullViewport(px, px);
  renderer.render(quad.scene, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1));
  session.end();
  quad.mesh.geometry.dispose();
  fieldTarget = rt;
  uMacroTex.value = rt.texture;
  uMacroBakeM.value = r.macroBakeM;
}

/** Free the bake and fall back to the compute path (tests, device loss). */
export function disposeMacroBake(): void {
  fieldTarget?.dispose();
  fieldTarget = null;
  uMacroTex.value.dispose();
  uMacroTex.value = neutralTexture();
  uMacroBakeM.value = 0;
}
