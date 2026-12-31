/* postSystemWebGpu.ts - the WebGPU twin of render/post/postSystem.ts.
 * Purpose: draw the scene into a half-float multisampled target, build the same
 * Jimenez bloom chain, and run ONE composite (grade, exposure, ACES, sRGB) onto
 * the canvas. The GLSL stages are ported function by function in postTsl.ts.
 * Inputs: the WebGPURenderer and REAL_V1.post (thresholds, levels, grade).
 * Outputs: beginScene()/composite(exposure), the same two-call contract App's
 * postDraw.ts uses on WebGL.
 * Invariants: target sizes follow the drawing buffer, colour space stays
 * NoColorSpace until the composite, and bloom up-passes ADD to the finer level
 * (autoClear off while they run). How to change safely: change the GLSL stage
 * and its TSL twin in postTsl.ts in one commit; the paired plate is the proof. */
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { float, texture, uv, vec2, vec3, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { REAL_V1 } from '../../config/realism';
import { postU, bloomKnee, bloomSafe, compositeColor } from './postTsl';

/** The screen-space cloud pass registered by CloudLabSystem on WebGPU. trace()
 * runs at the start of composite(), after the scene drew into `scene` (so its depth
 * texture exists) and before the bloom chain: it submits the raw trace/reconstruct
 * compute on the device queue. apply() submits the full-res upsample and returns the
 * blend material to draw into `scene` before bloom (null = no cloud this frame).
 * Both never render into post's own targets. */
export interface CloudScreenHook {
  trace(depth: THREE.DepthTexture): void;
  apply?(depth: THREE.DepthTexture): readonly MeshBasicNodeMaterial[] | null;
}

let cloudScreenHook: CloudScreenHook | null = null;

/** Install (or clear, with null) the screen cloud hook; CloudLabSystem is the sole owner. */
export function setCloudScreenHook(hook: CloudScreenHook | null): void {
  cloudScreenHook = hook;
}

type RT = THREE.WebGLRenderTarget;
type TexNode = Node<'vec4'> & { sample(coord: Node<'vec2'>): Node<'vec4'> };

/** One full-screen pass: a quad material and the target it draws into. */
interface Pass {
  readonly material: MeshBasicNodeMaterial;
  readonly target: RT;
}

const QUAD_GEOMETRY = new THREE.PlaneGeometry(2, 2);
const QUAD_CAMERA = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

/** Make a scene target carrying the frame's MSAA samples and a depth buffer. */
function sceneTarget(w: number, h: number): RT {
  const rw = Math.max(1, w);
  const rh = Math.max(1, h);
  /* C0: the depth texture is what the screen-space cloud compute reads. Three's
   * WebGPU backend allocates it with sampleCount = samples (multisampled depth,
   * read by textureLoad); storeMultisampledDepthBuffer must stay true or the
   * attachment becomes transient and cannot be bound. */
  const dt = new THREE.DepthTexture(rw, rh, THREE.FloatType);
  dt.minFilter = THREE.NearestFilter;
  dt.magFilter = THREE.NearestFilter;
  const rt = new THREE.WebGLRenderTarget(rw, rh, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: true, stencilBuffer: false,
    depthTexture: dt, storeMultisampledDepthBuffer: true,
    samples: REAL_V1.post.msaaSamples, colorSpace: THREE.NoColorSpace,
    generateMipmaps: false,
  });
  return rt;
}

/** Make one bloom level: no depth, linear filters, half float, no MSAA. */
function bloomTarget(w: number, h: number): RT {
  return new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: false, stencilBuffer: false,
    colorSpace: THREE.NoColorSpace, generateMipmaps: false,
  });
}

/** A node material drawing one sampled input over the full-screen quad. */
function passMaterial(rgb: (src: TexNode, texel: Node<'vec2'>) => Node<'vec3'>,
  src: THREE.Texture, texel: THREE.Vector2, additive = false): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    depthTest: false, depthWrite: false, fog: false,
    ...(additive ? { blending: THREE.AdditiveBlending, transparent: true } : {})
  });
  const tex = texture(src) as unknown as TexNode;
  // WebGPU render textures have row 0 at the top; uv() has v=0 at the bottom.
  const coord = vec2(uv().x, float(1).sub(uv().y));
  mat.colorNode = vec4(rgb(tex, coord), float(1));
  return mat;
}

/** 13-tap Jimenez downsample (bloomDown.frag.glsl). */
function downRgb(src: TexNode, texel: Node<'vec2'>): Node<'vec3'> {
  const tap = (x: number, y: number) => src.sample(uv().add(vec2(x, y).mul(texel))).rgb;
  const e = tap(0, 0);
  const corners = tap(-2, 2).add(tap(2, 2)).add(tap(-2, -2)).add(tap(2, -2));
  const edges = tap(0, 2).add(tap(-2, 0)).add(tap(2, 0)).add(tap(0, -2));
  const diag = tap(-1, 1).add(tap(1, 1)).add(tap(-1, -1)).add(tap(1, -1));
  return e.mul(0.125).add(corners.mul(0.03125)).add(edges.mul(0.0625)).add(diag.mul(0.125));
}

/** Four Karis-weighted taps with a per-tap knee (bloomPrefilter.glsl). */
function prefilterRgb(src: TexNode, texel: Node<'vec2'>): Node<'vec3'> {
  const o = texel.mul(0.5);
  const taps = [
    src.sample(uv().sub(vec2(o.x, o.y))).rgb,
    src.sample(uv().add(vec2(o.x, o.y.negate()))).rgb,
    src.sample(uv().add(vec2(o.x.negate(), o.y))).rgb,
    src.sample(uv().add(o)).rgb,
  ].map(bloomSafe);
  const w = taps.map((c) => float(1).div(float(1).add(
    c.r.mul(0.2126).add(c.g.mul(0.7152)).add(c.b.mul(0.0722))
  )));
  const sum = taps.reduce((a, c, i) => a.add(bloomKnee(c).mul(w[i]!)), vec3(0));
  return sum.div(w.reduce((a, x) => a.add(x), float(0)));
}

/** 3x3 tent upsample (bloomUp.frag.glsl), added into the finer level. */
function upRgb(src: TexNode, texel: Node<'vec2'>): Node<'vec3'> {
  const at = (x: number, y: number) => src.sample(uv().add(vec2(x, y).mul(texel))).rgb;
  const corners = at(-1, -1).add(at(1, -1)).add(at(-1, 1)).add(at(1, 1));
  const edges = at(-1, 0).add(at(1, 0)).add(at(0, -1)).add(at(0, 1));
  return corners.add(edges.mul(2)).add(at(0, 0).mul(4)).mul(1 / 16);
}

/** The whole post path, owned by the renderer handle for the frame's lifetime. */
export class PostSystemWebGpu {
  private readonly renderer: WebGPURenderer;
  private readonly quad = new THREE.Mesh(QUAD_GEOMETRY);
  // The quad IS the viewport; without this three can cull it against the
  // orthographic camera's near plane (WebGL twin does the same).
  private readonly quadScene = new THREE.Scene().add(this.quad);
  private scene!: RT;
  private levels: RT[] = [];
  private passes: Pass[] = [];
  private compositeMat!: MeshBasicNodeMaterial;
  private size = new THREE.Vector2();

  constructor(renderer: WebGPURenderer) {
    this.quad.frustumCulled = false;
    this.renderer = renderer;
    this.renderer.getDrawingBufferSize(this.size);
    this.build();
    const p = REAL_V1.post;
    postU.uThreshold.value = p.bloom.threshold;
    postU.uKnee.value = p.bloom.knee;
    postU.uClamp.value = p.bloom.clampLinear;
    postU.uRadius.value = p.bloom.radius;
    postU.uBloomStrength.value = p.bloom.enabled ? p.bloom.strength : 0;
    postU.uGradeOn.value = p.grade.enabled ? 1 : 0;
    postU.uGradeContrast.value = p.grade.contrast;
    postU.uGradeSaturation.value = p.grade.saturation;
    postU.uGradeShadowTint.value.set(...p.grade.shadowTint);
    postU.uGradeShadowTintLo.value = p.grade.shadowTintLo;
    postU.uGradeShadowTintHi.value = p.grade.shadowTintHi;
    postU.uGradeHighlightDesat.value = p.grade.highlightDesat;
    postU.uGradeGreenHueDeg.value = p.grade.greenHueDeg;
  }

  /** Allocate the targets and the full-screen passes once per resize. */
  private build(): void {
    const { x: w, y: h } = this.size;
    this.scene?.dispose();
    this.scene?.depthTexture?.dispose();
    for (const t of this.levels) t.dispose();
    this.scene = sceneTarget(w, h);
    this.levels = Array.from({ length: REAL_V1.post.bloom.levels }, (_, i) =>
      bloomTarget(w / 2 ** (i + 1), h / 2 ** (i + 1)));
    this.passes = this.levels.map((target, i) => {
      const src = i === 0 ? this.scene.texture : this.levels[i - 1]!.texture;
      const img = src.image as { width: number; height: number };
      const texel = new THREE.Vector2(1 / img.width, 1 / img.height);
      return {
        target,
        material: passMaterial(i === 0 ? prefilterRgb : downRgb, src, texel)
      };
    });
    for (let i = this.passes.length - 1; i > 0; i--) {
      const src = this.levels[i]!.texture;
      const img = src.image as { width: number; height: number };
      const texel = new THREE.Vector2(
        REAL_V1.post.bloom.radius / img.width,
        REAL_V1.post.bloom.radius / img.height
      );
      const target = this.levels[i - 1]!;
      this.passes.push({ target, material: passMaterial(upRgb, src, texel, true) });
    }
    const bloom = texture(this.levels[0]!.texture);
    const scene = texture(this.scene.texture);
    const compositeMat = new MeshBasicNodeMaterial({ depthTest: false, depthWrite: false, fog: false });
    const sceneTex = scene as unknown as TexNode;
    const bloomTex = bloom as unknown as TexNode;
    const coord = vec2(uv().x, float(1).sub(uv().y));
    compositeMat.colorNode = vec4(compositeColor(
      sceneTex.sample(coord).rgb, bloomTex.sample(coord).rgb), float(1));
    this.compositeMat = compositeMat;
  }

  /** Main-scene target for warm compiles (same render context as the live draw). */
  sceneTarget(): THREE.RenderTarget | null { return this.scene; }

  /** Point the main draw at the multisampled linear target. */
  beginScene(): void {
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    if (s.x !== this.size.x || s.y !== this.size.y) {
      this.size.copy(s);
      this.build();
    }
    this.renderer.setRenderTarget(this.scene);
    (this.renderer as unknown as { __sceneTarget?: unknown }).__sceneTarget = this.scene;
    this.renderer.clear();
  }

  /** Bloom chain + one composite; exposure is the rig value times the config. */
  composite(exposure: number): void {
    /* C1/C3: the half-res screen cloud trace runs after the scene draw (depth is
     * valid) and before the bloom chain; a failure inside the hook falls back to
     * the map. C2: the apply hook returns the blend material and its full-screen
     * quad is drawn INTO the scene target before bloom, so bloom and grading see
     * the clouds (blend dst*T + cloud keeps geometry under clear sky). */
    if (cloudScreenHook && this.scene.depthTexture) {
      cloudScreenHook.trace(this.scene.depthTexture);
      const applyMats = cloudScreenHook.apply?.(this.scene.depthTexture) ?? null;
      if (applyMats !== null) {
        const autoClearApply = this.renderer.autoClear;
        this.renderer.autoClear = false;
        for (const m of applyMats) this.draw(m, this.scene);
        this.renderer.autoClear = autoClearApply;
      }
    }
    postU.uExposure.value = exposure * REAL_V1.post.exposure;
    const autoClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    for (const pass of this.passes) this.draw(pass.material, pass.target);
    this.renderer.autoClear = autoClear;
    this.renderer.setRenderTarget(null);
    this.draw(this.compositeMat, null);
  }

  /** Draw the quad with one material into a target (null = canvas). */
  private draw(material: MeshBasicNodeMaterial, target: RT | null): void {
    this.quad.material = material;
    QUAD_CAMERA.name = material === this.compositeMat ? 'post.composite' : 'post.pass'; // PT.9a
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, QUAD_CAMERA);
  }

  dispose(): void {
    this.scene?.dispose();
    this.scene?.depthTexture?.dispose();
    for (const t of this.levels) t.dispose();
    for (const p of this.passes) p.material.dispose();
    this.compositeMat?.dispose();
  }
}
