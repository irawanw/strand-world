/* render/grass/bladeStripBake.ts - CP2.3 R2: the blade albedo strip, baked ONCE at boot.
 * Purpose: one real blade carries surface detail - a lighter midrib, a few darker
 *   veins, per-column speckle, a browned tip and a yellowed root. Baking it into a
 *   256x32 texture means the blade pass pays ONE fetch for all of it (CP2.4) instead
 *   of growing procedural noise in the fragment shader: detail becomes texture
 *   bandwidth, not ALU, on a pass that already draws ~1 M blades.
 * Inputs: the renderer (the bake needs one draw) and `REAL_V1.grass.strip`.
 * Outputs: `U.uBladeStrip` - R = luminance gain x STRIP_GAIN_ENCODE, G = browned-tip
 *   mask, B = yellowed-root mask (shaders/bladeStripBake.frag.glsl). Unarmed (`?rk=STRIP`, or any live
 *   URL) the bake NEVER runs and the uniform keeps its 1x1 identity texel.
 * Invariants: the bake is deterministic - `uSeed` comes from core/rng with the
 *   purpose 'bladeStrip', so the same strip every boot and no golden ever sees it
 *   move; it runs before the first frame, prints its own cost (`[bladeStrip]
 *   baked in N ms`, the budget is 5 ms) and prints the channel census it reads back
 *   (a flat R range means the bake drew nothing, and CP2.4 would inherit that as a
 *   dead sward); it restores the render target it found, so
 *   whatever the boot sequence had bound is still bound afterwards; nothing reads the
 *   texture until CP2.4, so this CP cannot move a pixel.
 * How to change safely: keep the texel format RGBA8/UnsignedByte (CP2.4 multiplies
 *   one channel and mixes with two masks, all 8-bit), keep the quad in NDC space
 *   (shaders/postFullscreen.vert.glsl uses no matrices), and if the strip grows
 *   past 8 veins raise the bake shader's loop bound too. `generateMipmaps` is set
 *   but the SAMPLER never asks for a mip level (minFilter stays LinearFilter): RL2.13
 *   answered the minified blade a different way - the blade fades the strip's CONTRAST
 *   to the mean written here (`U.uStripMean`) once one screen pixel covers more than one
 *   texel (shaders/grass/bladeFootprint.glsl `stripDetail`). If you ever switch to a real
 *   mip chain, keep that mean's decode (R / STRIP_GAIN_ENCODE) or the far sward halves. */
import * as THREE from 'three';
import { hashString, rand } from '../../core/rng';
import { REAL_V1 } from '../../config/realism';
import { realGroupArmed } from '../shared/realDefines';
import { U } from '../shared/uniforms';
import { resolveGlsl } from '../shared/glslIncludes';
import VERT_SRC from '../../shaders/bladeStripBake.vert.glsl?raw';
import FRAG_SRC from '../../shaders/bladeStripBake.frag.glsl?raw';

const VERT = resolveGlsl(VERT_SRC);
const FRAG = resolveGlsl(FRAG_SRC);

/** Texels along the blade: 256 columns is one every 4 mm of a 1 cm-wide, 30 cm blade. */
export const STRIP_U_PX = 256;
/** Texels across the blade: the midrib and 4+4 veins need to stay resolvable. */
export const STRIP_V_PX = 32;
/** The rng purpose that seeds the bake (same string every boot = same strip). */
const STRIP_PURPOSE = 'bladeStrip';
/** What R stores: the gain TIMES this. An RGBA8 target clamps at 1.0, so the brief's
 * raw multiplier would bake the midrib's 1.12 as 1.0 - a rib that cannot be bright.
 * The bake halves, CP2.4 doubles, and the identity texel is R = 128, not 255. The
 * shader cannot import this constant, so bladeStripBake.test.ts ties the two. */
export const STRIP_GAIN_ENCODE = 0.5;
/** The boot budget the brief sets for this bake, in ms. */
const STRIP_BUDGET_MS = 5;

/** The strip's uniforms, from config. Split from the draw so a test can read the
 * numbers without a GL context. */
export function stripUniforms(t = REAL_V1.grass.strip): {
  uRib: { value: THREE.Vector4 };
  uVein: { value: THREE.Vector4 };
  uTip: { value: THREE.Vector4 };
  uSpeckle: { value: number };
  uSeed: { value: number };
} {
  return {
    uRib: { value: new THREE.Vector4(t.midribW, t.midribLight, 0, 0) },
    uVein: { value: new THREE.Vector4(t.veins, t.veinDark, t.veinW, 0) },
    uTip: { value: new THREE.Vector4(t.tipBrownFrom, t.tipBrownRagged, t.rootYellowTo, 0) },
    uSpeckle: { value: t.speckle },
    // The bake-time hash phase: deterministic, and never read at runtime.
    uSeed: { value: rand(hashString(STRIP_PURPOSE), 0, 0) }
  };
}

/** Bake the strip and put it in `U.uBladeStrip`. A no-op unless the STRIP group is
 * armed, so a live page never pays for a texture nothing reads.
 * The 5 ms budget prices the DRAW (8 k texels). What it cannot price is the driver
 * compiling and linking one more program, which three does inside the first
 * render() - the boot print includes it, which is why the line is worth reading. */
export function bootBladeStrip(renderer: THREE.WebGLRenderer): void {
  if (!realGroupArmed('STRIP')) return;
  const t0 = performance.now();
  const rt = new THREE.WebGLRenderTarget(STRIP_U_PX, STRIP_V_PX, {
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false
  });
  rt.texture.name = 'bladeStrip';
  rt.texture.wrapS = THREE.ClampToEdgeWrapping;
  rt.texture.wrapT = THREE.ClampToEdgeWrapping;
  rt.texture.generateMipmaps = true;
  // Data, not colour: the blade pass multiplies with R and mixes with G/B, so no
  // sRGB decode may ever be applied to it.
  rt.texture.colorSpace = THREE.NoColorSpace;

  const mat = new THREE.ShaderMaterial({
    name: 'grass.bladeStripBake',
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: stripUniforms(),
    depthTest: false,
    depthWrite: false
  });
  // bladeStripBake.vert.glsl emits gl_Position = position.xy, so the quad is the
  // whole clip volume and no camera transform is involved.
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  const scene = new THREE.Scene();
  scene.add(quad);
  const cam = new THREE.Camera();

  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.render(scene, cam);
  const ms = performance.now() - t0;
  /* Read the strip back ONCE, at boot, and say what it holds. Nothing samples it
   * until CP2.4, so a bake that silently produced a flat black quad would be
   * invisible for a whole checkpoint and would then read as a dead sward; these
   * four numbers say the midrib, the veins and both masks really landed. Bench
   * only (one readback, before the first frame), and the runner mirrors the page
   * console with GOLDEN_CONSOLE=1. */
  const px = new Uint8Array(STRIP_U_PX * STRIP_V_PX * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, STRIP_U_PX, STRIP_V_PX, px);
  renderer.setRenderTarget(prev);

  rt.texture.needsUpdate = true;
  U.uBladeStrip.value = rt.texture;
  quad.geometry.dispose();
  mat.dispose();

  census(px, ms);
}

/** Read the baked texels ONCE, at boot: print the census (a flat R range means the bake
 * drew nothing, and CP2.4 would inherit that as a dead sward) and write the strip's own
 * box mean into `U.uStripMean`.
 * The mean is DECODED the way the shader decodes it (R / STRIP_GAIN_ENCODE). It is the
 * value a minified blade fades to (shaders/grass/bladeFootprint.glsl): the box filter a
 * mip level performs IS this mean, so a blade too small to resolve the midrib keeps the
 * light the midrib would have averaged to, not a flat 1.0 that would brighten the far
 * sward. Same readback as the print, so no second upload. Bench only, before frame one;
 * the runner mirrors the page console with GOLDEN_CONSOLE=1. */
function census(px: Uint8Array, ms: number): void {
  let rMin = 255;
  let rMax = 0;
  let gMax = 0;
  let bMax = 0;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i]! < rMin) rMin = px[i]!;
    if (px[i]! > rMax) rMax = px[i]!;
    if (px[i + 1]! > gMax) gMax = px[i + 1]!;
    if (px[i + 2]! > bMax) bMax = px[i + 2]!;
    rSum += px[i]!;
    gSum += px[i + 1]!;
    bSum += px[i + 2]!;
  }
  const n = px.length / 4;
  U.uStripMean.value.set((rSum / n / 255) / STRIP_GAIN_ENCODE, gSum / n / 255, bSum / n / 255);
  console.info(`[bladeStrip] baked in ${ms.toFixed(2)} ms ` +
    `r ${rMin}..${rMax} tipMask<=${gMax} rootMask<=${bMax} ` +
    `mean ${U.uStripMean.value.x.toFixed(3)}/${U.uStripMean.value.y.toFixed(3)}`);
  if (ms > STRIP_BUDGET_MS) console.warn(`[bladeStrip] over its ${STRIP_BUDGET_MS} ms boot budget`);
  if (rMax === rMin) console.warn('[bladeStrip] the strip is FLAT - the bake drew nothing');
}
