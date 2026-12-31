/* postSystem.ts - CP1.10 + CP1.11: the scene renders into a half-float target,
 * the bloom chain builds a glow from it, and ONE composite pass
 * (shaders/postComposite.frag.glsl) puts bloom + exposure + ACES + sRGB on the
 * canvas.
 *
 * Purpose: two things the per-material path cannot do. Highlights survive the
 * frame (an 8.0 sky pixel reaches the tone curve as 8.0 instead of being clamped
 * by the first material that touched it), which is what bloom needs; and blends
 * resolve in linear light before the curve, so a grass blade over the ground and
 * the ground agree about what "50 % of each" means. It is also the only place a
 * grade (CP1.12) can live.
 *
 * Inputs: the WebGLRenderer (created with `antialias: false` when this system is
 * armed and `post.msaaSamples > 0`, because the target carries the samples),
 * `REAL_V1.post`, and the exposure App already computes for the rig.
 * Outputs: `sceneRT` (linear half float, `post.msaaSamples` samples, depth), the
 * bloom levels, and the composite draw. `beginScene()` is App's cue to point the
 * main draw at the target; `composite()` is the passes themselves.
 *
 * Invariants:
 * - Arm = `realOn() && post.enabled && !rk=POST`; bloom additionally needs
 *   `post.bloom.enabled && !rk=BLOOM`. These kill switches have no shader term to
 *   undefine - the pass either exists or it does not - so the `rk=` bag is read on
 *   the CPU here, the way CP1.7's sward arm is. Live never constructs this system,
 *   and App then keeps `toneMapping = ACESFilmicToneMapping`: live's programs are
 *   byte-identical.
 * - `sceneRT.texture.colorSpace` stays NoColorSpace. Three encodes to sRGB only
 *   for the canvas; if the target were tagged sRGB the materials would encode
 *   into it and the composite would encode twice (the washed-out-frame bug).
 * - With this system armed the renderer is on NoToneMapping, so every material's
 *   `<tonemapping_fragment>` compiles to nothing. Setting `toneMappingExposure`
 *   anyway would do nothing at all - the composite owns the exposure now.
 * - The target follows `renderer.getDrawingBufferSize` at the start of each
 *   frame (a two-integer compare), so every resize path - window, `?res=`, the
 *   WebGPU fallback - is covered without App having to remember a hook. The bloom
 *   levels follow it in the same branch.
 * - The up passes run with `renderer.autoClear` off. They ADD to the level they
 *   write; a clear would erase the downsampled level and the composite would get
 *   a blocky copy of the coarsest level instead of a glow.
 *
 * How to change safely: every pass here costs a full-screen draw at its own
 * level's size, all inside the r:post segment (budget 1.2 ms with bloom and the
 * CP1.12 grade, 1920x1080 default quality on a 3060). Any new stage gets its own
 * `rk=` name in
 * debug/kills.ts and its own arm next to `bloomArmed`, never a shared one.
 */
import * as THREE from 'three';
import { REAL_V1 } from '../../config/realism';
import { dbgViewDefines } from '../../debug/kills';
import { U } from '../shared/uniforms';
import bloomDownSrc from '../../shaders/bloomDown.frag.glsl?raw';
import bloomPrefilterSrc from '../../shaders/bloomPrefilter.frag.glsl?raw';
import bloomUpSrc from '../../shaders/bloomUp.frag.glsl?raw';
import fragSrc from '../../shaders/postComposite.frag.glsl?raw';
import vertSrc from '../../shaders/postFullscreen.vert.glsl?raw';
import { realGroupArmed } from '../shared/realDefines';
import { resolveGlsl } from '../shared/glslIncludes';

/** The GPU segment App opens around `composite()` (bench names it `r:post`). */
export const POST_SEGMENT = 'r:post';

/** True when this frame must go through the target + composite. Read on the CPU:
 * the pass is a path through the frame, not a term inside a shader. */
export function postArmed(): boolean {
  return REAL_V1.post.enabled && realGroupArmed('POST');
}

/** True when the bloom chain runs this frame. Needs the post pass (it reads the
 * linear target) AND its own config flag AND its own kill. */
export function bloomArmed(): boolean {
  const b = REAL_V1.post.bloom;
  return postArmed() && b.enabled && realGroupArmed('BLOOM');
}

/** True when the CP1.12 grade runs this frame. Same three conditions: it lives in
 * the composite, so no post pass means no grade. When it is false the composite
 * MIXES grade() out (not weights it 0), which is what makes `?rk=GRADE` and the
 * live path byte-identical to CP1.11b - grade() is only neutral at its identity
 * values for non-negative input. */
export function gradeArmed(): boolean {
  const g = REAL_V1.post.grade;
  return postArmed() && g.enabled && realGroupArmed('GRADE');
}

/** The canvas size, in device pixels, written into `out`. Never zero: a 0x0
 * target throws when the first texture is attached to it. */
function drawingBufferPx(renderer: THREE.WebGLRenderer, out: THREE.Vector2): THREE.Vector2 {
  renderer.getDrawingBufferSize(out);
  out.set(Math.max(1, Math.round(out.x)), Math.max(1, Math.round(out.y)));
  return out;
}

/** The size of bloom level `i`: 1/2, 1/4, 1/8 ... of the scene, never under 1. */
export function bloomLevelSize(scene: THREE.Vector2, i: number, out: THREE.Vector2): THREE.Vector2 {
  const d = 2 ** (i + 1);
  return out.set(Math.max(1, Math.round(scene.x / d)), Math.max(1, Math.round(scene.y / d)));
}

/** CP3.3 `?dbg=litteratlas`: the composite's atlas sampler, and ONLY when that view
 * compiled - a live composite carries no litter uniform, so neither its program nor its
 * pixels move. It binds THE shared `U` object, so the texture `armLitterAtlas` writes at
 * boot is this sampler's value with no second reference to keep in step. Its own function
 * because the constructor is exactly at the structure_check fn-length cap. */
function dbgLitterUniform(): Record<string, THREE.IUniform> {
  return dbgViewDefines().REAL_DBG_LITTERATLAS !== undefined
    ? { uLitterAtlas: U.uLitterAtlas }
    : {};
}

/** One full-screen stage of the chain: a material plus the two uniforms the pass
 * rewrites every frame. The holders are fields so the writes reach the material -
 * three wants an object literal with an index signature for `uniforms`. */
class PostPass {
  readonly uSrc = { value: null as THREE.Texture | null };
  readonly uTexel = { value: new THREE.Vector2(1, 1) };
  readonly material: THREE.RawShaderMaterial;

  constructor(frag: string, extra?: Record<string, { value: number }>, additive = false) {
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: resolveGlsl(vertSrc),
      fragmentShader: resolveGlsl(frag),
      uniforms: { uSrc: this.uSrc, uTexel: this.uTexel, ...(extra ?? {}) },
      depthTest: false,
      depthWrite: false,
      ...(additive ? { blending: THREE.AdditiveBlending } : {}),
    });
  }
}

export class PostSystem {
  /** Linear-light scene colour: half float keeps the sky's 8.0 for the curve. */
  readonly sceneRT: THREE.WebGLRenderTarget;
  /** The bloom levels, finest first: 1/2, 1/4, 1/8, ... of `sceneRT`, one per
   * `post.bloom.levels`. Built once in the constructor; a resize only calls
   * `setSize` on them, nothing in this file allocates per frame. */
  readonly bloomRTs: THREE.WebGLRenderTarget[] = [];
  /** the composite's exposure uniform, held so `composite` writes the live value */
  private readonly uExposure: { value: number };
  /** the composite's bloom weight: 0 whenever the chain is disarmed */
  private readonly uBloomStrength: { value: number };
  /** what the composite adds: the finest bloom level, or the scene while off. Never an
   * uninitialised bloom level - a NaN there times 0 is still NaN and would black the frame. */
  private readonly uBloom: { value: THREE.Texture };
  /** CP1.12 - the grade's uniforms, held so `composite` pushes the config every
   * frame (the debug panel edits REAL_V1 live) without allocating. `uGradeOn` is
   * the kill, and it MIXES the grade out rather than zeroing the knobs. */
  private readonly uGradeOn: { value: number };
  private readonly uGradeContrast: { value: number };
  private readonly uGradeSaturation: { value: number };
  private readonly uGradeShadowTint: { value: THREE.Vector3 };
  private readonly uGradeShadowTintLo: { value: number };
  private readonly uGradeShadowTintHi: { value: number };
  private readonly uGradeHighlightDesat: { value: number };
  private readonly uGradeGreenHueDeg: { value: number };
  private readonly material: THREE.RawShaderMaterial;
  private readonly quad: THREE.Mesh<THREE.PlaneGeometry, THREE.RawShaderMaterial>;
  private readonly fsScene = new THREE.Scene();
  private readonly fsCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly px = new THREE.Vector2();
  private readonly level = new THREE.Vector2();
  private readonly texel = new THREE.Vector2();
  private readonly prefilter: PostPass;
  private readonly down: PostPass;
  private readonly up: PostPass;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    drawingBufferPx(renderer, this.px);
    this.sceneRT = new THREE.WebGLRenderTarget(this.px.x, this.px.y, {
      type: REAL_V1.post.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
      samples: REAL_V1.post.msaaSamples,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.sceneRT.texture.minFilter = THREE.LinearFilter;
    this.sceneRT.texture.magFilter = THREE.LinearFilter;
    this.sceneRT.texture.generateMipmaps = false;
    this.uExposure = { value: 1 };
    this.uBloomStrength = { value: 0 };
    this.uBloom = { value: this.sceneRT.texture }; // off: the scene itself, weighted 0
    const g = REAL_V1.post.grade;
    this.uGradeOn = { value: 0 };
    this.uGradeContrast = { value: g.contrast };
    this.uGradeSaturation = { value: g.saturation };
    this.uGradeShadowTint = { value: new THREE.Vector3(g.shadowTint[0], g.shadowTint[1], g.shadowTint[2]) };
    this.uGradeShadowTintLo = { value: g.shadowTintLo };
    this.uGradeShadowTintHi = { value: g.shadowTintHi };
    this.uGradeHighlightDesat = { value: g.highlightDesat };
    this.uGradeGreenHueDeg = { value: g.greenHueDeg };
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: resolveGlsl(vertSrc),
      fragmentShader: resolveGlsl(fragSrc), // the composite includes post/tonemap.glsl
      defines: dbgViewDefines(), // named `?dbg=` views: nan (CP1.11d), litteratlas (CP3.3)
      uniforms: {
        uScene: { value: this.sceneRT.texture },
        uBloom: this.uBloom,
        uBloomStrength: this.uBloomStrength,
        uExposure: this.uExposure,
        uGradeOn: this.uGradeOn,
        uGradeContrast: this.uGradeContrast,
        uGradeSaturation: this.uGradeSaturation,
        uGradeShadowTint: this.uGradeShadowTint,
        uGradeShadowTintLo: this.uGradeShadowTintLo,
        uGradeShadowTintHi: this.uGradeShadowTintHi,
        uGradeHighlightDesat: this.uGradeHighlightDesat,
        uGradeGreenHueDeg: this.uGradeGreenHueDeg, ...dbgLitterUniform(), // CP3.3, see helper
      },
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false; // the quad IS the viewport; no camera cull
    this.fsScene.add(this.quad);
    const b = REAL_V1.post.bloom;
    this.prefilter = new PostPass(bloomPrefilterSrc, {
      uThreshold: { value: b.threshold },
      uKnee: { value: b.knee },
      uClamp: { value: b.clampLinear },
    });
    this.down = new PostPass(bloomDownSrc);
    this.up = new PostPass(bloomUpSrc, undefined, true);
    for (let i = 0; i < b.levels; i++) {
      bloomLevelSize(this.px, i, this.level);
      const rt = new THREE.WebGLRenderTarget(this.level.x, this.level.y, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        stencilBuffer: false,
      });
      rt.texture.minFilter = THREE.LinearFilter;
      rt.texture.magFilter = THREE.LinearFilter;
      rt.texture.generateMipmaps = false;
      this.bloomRTs.push(rt);
    }
  }

  /** Point the main draw at the target. App calls it right before
   * `renderer.render(scene, camera)`; it also catches a size change. */
  /** Main-scene target for warm compiles (same render context as the live draw). */
  sceneTarget(): THREE.RenderTarget | null { return this.sceneRT; }

  beginScene(): void {
    drawingBufferPx(this.renderer, this.px);
    if (this.px.x !== this.sceneRT.width || this.px.y !== this.sceneRT.height) {
      this.sceneRT.setSize(this.px.x, this.px.y);
      for (let i = 0; i < this.bloomRTs.length; i++) {
        bloomLevelSize(this.px, i, this.level);
        this.bloomRTs[i]!.setSize(this.level.x, this.level.y);
      }
    }
    this.renderer.setRenderTarget(this.sceneRT);
    (this.renderer as unknown as { __sceneTarget?: unknown }).__sceneTarget = this.sceneRT;
  }

  /** Bloom chain, then tone-map the target onto the canvas. `exposure` is the
   * rig's value; `post.exposure` is the config knob on top of it (1 = unchanged). */
  composite(exposure: number): void {
    const on = bloomArmed() && this.bloomRTs.length > 0;
    if (on) this.runBloom();
    // Off: the scene target, weighted 0 - a finite texture, so the composite is
    // byte-identical to the CP1.10 plate.
    this.uBloom.value = on ? this.bloomRTs[0]!.texture : this.sceneRT.texture;
    // Divided by the number of levels: the up chain ADDS one tent per level, so a
    // deeper chain must not mean a brighter frame - the config `strength` is the
    // weight of the whole glow, not of one level.
    const b = REAL_V1.post.bloom;
    this.uBloomStrength.value = on ? b.strength / this.bloomRTs.length : 0;
    // The CP1.12 grade, pushed from config every frame so the debug panel stays
    // live (the same reason uExposure is written here). Mixed out, not zeroed,
    // when disarmed - see gradeArmed.
    const g = REAL_V1.post.grade;
    const tint = g.shadowTint;
    this.uGradeOn.value = gradeArmed() ? 1 : 0;
    this.uGradeContrast.value = g.contrast;
    this.uGradeSaturation.value = g.saturation;
    this.uGradeShadowTint.value.set(tint[0], tint[1], tint[2]);
    this.uGradeShadowTintLo.value = g.shadowTintLo;
    this.uGradeShadowTintHi.value = g.shadowTintHi;
    this.uGradeHighlightDesat.value = g.highlightDesat;
    this.uGradeGreenHueDeg.value = g.greenHueDeg;
    // The chain leaves the quad wearing the last bloom stage; without this the
    // canvas would get the tent of a 1/8 level instead of the frame (87 % black,
    // caught on the CP1.11 plate). The composite owns the quad for its own draw.
    this.quad.material = this.material;
    this.renderer.setRenderTarget(null);
    this.uExposure.value = exposure * REAL_V1.post.exposure;
    this.renderer.render(this.fsScene, this.fsCamera);
  }

  /** prefilter -> down to the smallest -> tent back up, all inside r:post. */
  private runBloom(): void {
    const levels = this.bloomRTs;
    const finest = levels[0]!;
    this.texel.set(1 / this.sceneRT.width, 1 / this.sceneRT.height);
    this.run(this.prefilter, finest, this.sceneRT.texture, this.texel);
    for (let i = 0; i + 1 < levels.length; i++) {
      const src = levels[i]!;
      this.texel.set(1 / src.width, 1 / src.height);
      this.run(this.down, levels[i + 1]!, src.texture, this.texel);
    }
    // Additive: the level being written already holds the downsampled one, so
    // three must not clear it first. Restored before the composite draw.
    const hadClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    for (let i = levels.length - 1; i > 0; i--) {
      const coarse = levels[i]!;
      // The tent filters the COARSE level, so its step is radius / the size it READS.
      // At 1/destination the taps stay inside one coarse texel and every halo in the
      // frame keeps the square shape of the down box - CP1.11's failure.
      const r = REAL_V1.post.bloom.radius;
      this.texel.set(r / coarse.width, r / coarse.height);
      this.run(this.up, levels[i - 1]!, coarse.texture, this.texel);
    }
    this.renderer.autoClear = hadClear;
  }

  /** One full-screen stage into `target` (null = the canvas). */
  private run(
    pass: PostPass,
    target: THREE.WebGLRenderTarget | null,
    src: THREE.Texture,
    texel: THREE.Vector2,
  ): void {
    pass.uSrc.value = src;
    pass.uTexel.value.copy(texel);
    this.quad.material = pass.material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.fsScene, this.fsCamera);
  }

  dispose(): void {
    this.quad.geometry.dispose();
    this.material.dispose();
    this.prefilter.material.dispose();
    this.down.material.dispose();
    this.up.material.dispose();
    this.sceneRT.dispose();
    for (const rt of this.bloomRTs) rt.dispose();
  }
}
