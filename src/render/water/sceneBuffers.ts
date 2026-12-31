/* sceneBuffers.ts - the two extra passes the sea shading needs.
 * Purpose: `water.frag` cannot know what is behind or below the surface from the
 * main pass alone, so this renders the scene twice more, at reduced resolution,
 * before the frame:
 *   REFRACTION - the opaque scene + a depth texture, at `refraction.scale` of the
 *     drawing buffer. The sea samples it to bend the bed under the surface and to
 *     turn the pixel's water column into a Beer-Lambert transmission
 *     `T = exp(-absorption * thickness)`, which is what makes a 1 m shelf pale and a
 *     30 m basin near-black instead of one flat teal.
 *   REFLECTION - the scene drawn by a camera MIRRORED about the sea plane with an
 *     oblique near plane (the mirror camera lives in ./mirrorCamera.ts),
 *     alpha-cleared so the analytic sky shows through wherever nothing was drawn.
 *     It gives the coast, the cliffs and the scatter their mirror image in the
 *     first 200 m, which a sky function cannot produce.
 * Inputs: the renderer; the objects to hide (the sea itself - it must not refract
 * or mirror itself). Outputs: the uniform values `water.frag` reads
 * (`uSceneColor`, `uSceneDepth`, `uReflection`, `uReflMatrix`, `uResolution`,
 * `uNearFar`, `uCamForward`) plus `info()` for `__STRAND`.
 * Cost model (the reason for the gates): each pass is a full scene render. At
 * 1440p and scale 0.5 the terrain pass costs roughly a quarter of the main frame
 * each, so both are skipped whenever the sea cannot be on screen, on TWO tests.
 *   1. Here: `seaReach()` projects the four frustum corner rays onto the sea
 *      plane and requires a hit inside `VISIBLE_RANGE_M` in front of the camera;
 *      the reflection additionally requires the eye to be ABOVE the water.
 *   2. In the caller (`waterSurface.ts`): real water must lie within
 *      `WATER_V1.passesRangeM` of the camera, answered by the baked world-depth
 *      lattice (`world/depth/depthField.anyWaterNear`).
 * Test 1 alone does NOT keep the passes off inland poses: a frustum ray meets the
 * infinite plane y = seaLevel whenever the camera looks downhill at ground that is
 * hundreds of metres above it, so both passes were being paid for in the middle of
 * the meadow, where the sea is not on screen and cannot be mirrored.
 * Invariants: both targets are HalfFloat and are rendered with three's tone
 * mapping DISABLED (three does that automatically for any non-XR render target,
 * see three.module.js `getParameters`: tone mapping is only applied when the
 * current target is null), so what the sea samples is LINEAR HDR, matching the
 * rest of the frame before the tone map. The depth texture is the raw non-linear
 * depth; `water.frag` linearises it with `uNearFar`. The reflection target
 * carries NO mipmap chain and `water.frag` samples it at LOD 0: an LOD lookup
 * into a chain that does not exist reads uninitialised VRAM on ANGLE-GL.
 * PORT EDITS (WebGPU): `WebGLRenderTarget` -> common `RenderTarget` (same
 * HalfFloat colour + DepthTexture layout on both backends); the renderer is
 * typed to the common `Renderer`, and the mirror's oblique near plane is derived
 * from `renderer.coordinateSystem` (see mirrorCamera.ts PORT EDITS). Both
 * targets are registered with seaParity for the O5 numeric readback. No shader,
 * size, filter or clear-state difference.
 * How to change safely: keep the two targets' size in sync with the drawing
 * buffer through `setSize()` (called from the water system every frame - it is a
 * cheap compare), and keep `uNearFar` in step with the camera's actual near/far
 * or the water thickness will drift with the LOD. */
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { MirrorCamera } from './mirrorCamera';
import { registerSeaTarget } from './seaParity';

/** How far the sea can still matter for the refraction/reflection passes: past the
 * fog the water is the sky colour anyway, so a hit further out than this does not
 * justify two scene renders. */
const VISIBLE_RANGE_M = 4000;
/** Up to here the passes show in full; between the two they fade. */
const VISIBLE_FULL_M = 2500;

export interface SeaBufferUniforms {
  uSceneColor: { value: THREE.Texture | null };
  uSceneDepth: { value: THREE.Texture | null };
  uResolution: { value: THREE.Vector2 };
  uNearFar: { value: THREE.Vector2 };
  uCamForward: { value: THREE.Vector3 };
  uReflection: { value: THREE.Texture | null };
  uReflMatrix: { value: THREE.Matrix4 };
}

export interface SeaBufferInfo {
  refractionMs: number;
  reflectionMs: number;
  refractionDrawn: boolean;
  reflectionDrawn: boolean;
  /** 0..1 fade by the distance of the nearest sea on screen (`seaReach`). */
  reach: number;
  /** What each pass actually drew on its last rendered frame, from `renderer.info`.
   * The two passes are geometry-bound and their content is a knob, so the only
   * honest way to read the gate - "the mirror still shows the rocks and the palms,
   * and it does not cost the frame" - is the draw count and triangle count per
   * pass, not the pixels: the mirrored palm is a few texels, while its instances
   * are thousands. */
  refractionCalls: number;
  refractionTris: number;
  reflectionCalls: number;
  reflectionTris: number;
}

/** One offscreen pass's inputs (the two passes share them). */
export interface SeaPassInput {
  scene: THREE.Scene;
  camera: THREE.Camera;
  seaLevelM: number;
  enabled: boolean;
  hide: THREE.Object3D[];
}

export interface SeaBuffers {
  uniforms: SeaBufferUniforms;
  /** Match both targets to the drawing buffer (scaled). Cheap: returns early when
   * the size did not change. */
  setSize(widthPx: number, heightPx: number, refractionScale: number, reflectionScale: number): void;
  /** Start a frame. With `alternate` the two passes take turns - one offscreen scene
   * render per frame, each buffer exactly one frame old - which is what keeps the sea
   * inside the 3060 budget; with false both draw every frame. */
  beginFrame(alternate: boolean): void;
  /** Draw the opaque scene into the refraction target. Returns false (and draws
   * nothing) when the sea plane is not in the frustum. */
  renderRefraction(pass: SeaPassInput): void;
  /** Draw the mirrored scene. Skipped when disabled or when the eye is under water. */
  renderReflection(pass: SeaPassInput): void;
  info(): SeaBufferInfo;
  dispose(): void;
}

/** How strongly the passes may show, by the nearest sea on screen: 1 up to
 * VISIBLE_FULL_M, 0 from VISIBLE_RANGE_M (the pass is then not drawn). Projects the
 * four frustum corners down from the camera to y = seaLevel. The ramp is what keeps a
 * climb from switching the whole sea's colour in one frame. Under water counts as 1:
 * the surface is then seen from below. */
function seaReach(camera: THREE.Camera, seaLevelM: number): number {
  if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera !== true) return 1;
  const origin = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  if (origin.y < seaLevelM) return 1;
  let nearest = Infinity;
  for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    const dir = new THREE.Vector3(x, y, 0.5).unproject(camera).sub(origin);
    if (Math.abs(dir.y) < 1e-6) continue;
    const t = (seaLevelM - origin.y) / dir.y;
    if (t > 0) nearest = Math.min(nearest, t * dir.length());
  }
  return 1 - THREE.MathUtils.smoothstep(nearest, VISIBLE_FULL_M, VISIBLE_RANGE_M);
}

/** Draw with `hide` invisible, then restore exactly their prior visibility. */
function withHidden(scene: THREE.Scene, hide: THREE.Object3D[], draw: () => void): void {
  const was: boolean[] = hide.map((o) => o.visible);
  for (const o of hide) o.visible = false;
  draw();
  hide.forEach((o, i) => (o.visible = was[i]!));
}

class SeaBuffersSystem implements SeaBuffers {
  readonly uniforms: SeaBufferUniforms;

  private readonly sceneTarget: THREE.RenderTarget;
  private readonly reflTarget: THREE.RenderTarget;
  private readonly mirror = new MirrorCamera();
  private readonly scratchClearColour = new THREE.Color();
  private wPx = 0;
  private hPx = 0;
  private refScale = 0;
  private reflScale = 0;
  private refractionMs = 0;
  private reflectionMs = 0;
  private refractionDrawn = false;
  private reflectionDrawn = false;
  private reach = 1;
  private refractionCalls = 0;
  private refractionTris = 0;
  private reflectionCalls = 0;
  private reflectionTris = 0;
  // 0 = both offscreen passes draw this frame; 1 = each pass draws only its own
  // (WATER_V1.passesAlternate), which halves the geometry cost of the see-through sea.
  private parity = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer | WebGPURenderer) {
    // WebGLRenderer rejects a base RenderTarget (it needs `isWebGLRenderTarget`);
    // WebGPURenderer uses the common class. The layout, filters and depth texture
    // are identical, so only the constructor differs.
    const webgl = (renderer as unknown as { isWebGLRenderer?: boolean }).isWebGLRenderer === true;
    const make = (opts: THREE.RenderTargetOptions): THREE.RenderTarget =>
      webgl ? new THREE.WebGLRenderTarget(1, 1, opts) : new THREE.RenderTarget(1, 1, opts);
    this.sceneTarget = make({
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      generateMipmaps: false
    });
    this.sceneTarget.depthTexture = new THREE.DepthTexture(1, 1);
    this.sceneTarget.depthTexture.minFilter = THREE.NearestFilter;
    this.sceneTarget.depthTexture.magFilter = THREE.NearestFilter;

    this.reflTarget = make({
      type: THREE.HalfFloatType,
      // `water.frag` samples the mirror at LOD 0 (`textureLod(uReflection, puv,
      // 0.0)`); a roughness LOD would read an undefined chain, which on
      // ANGLE-GL is uninitialised VRAM - the "TV static". three never mipmaps a
      // render target, so no chain exists and none is wanted.
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: true
    });

    this.uniforms = {
      uSceneColor: { value: this.sceneTarget.texture },
      uSceneDepth: { value: this.sceneTarget.depthTexture },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uNearFar: { value: new THREE.Vector2(0.1, 20000) },
      uCamForward: { value: new THREE.Vector3(0, 0, -1) },
      uReflection: { value: this.reflTarget.texture },
      uReflMatrix: { value: new THREE.Matrix4() }
    };
    // Harness-only: O5 compares the raw colour, depth and mirror buffers.
    registerSeaTarget('sceneTarget', this.sceneTarget);
    registerSeaTarget('sceneDepth', this.sceneTarget);
    registerSeaTarget('reflTarget', this.reflTarget);
  }

  setSize(widthPx: number, heightPx: number, refractionScale: number, reflectionScale: number): void {
    // The scales are part of the key: the GUI can retune them without the canvas
    // changing size, and a stale target would silently sample at the old
    // resolution. The screen-space key, in DRAWING-BUFFER pixels: `water.frag`
    // divides gl_FragCoord by this, so it is the canvas size, never the
    // (smaller) target size - the scale only changes how much detail a sample
    // carries, not where it lands. Written before the early-out, because it must
    // track the canvas even in a frame where the targets themselves did not
    // change.
    this.uniforms.uResolution.value.set(widthPx, heightPx);
    if (widthPx === this.wPx && heightPx === this.hPx && this.refScale === refractionScale && this.reflScale === reflectionScale) return;
    this.wPx = widthPx;
    this.hPx = heightPx;
    this.refScale = refractionScale;
    this.reflScale = reflectionScale;
    this.sceneTarget.setSize(Math.max(1, Math.floor(widthPx * refractionScale)), Math.max(1, Math.floor(heightPx * refractionScale)));
    this.reflTarget.setSize(Math.max(1, Math.floor(widthPx * reflectionScale)), Math.max(1, Math.floor(heightPx * reflectionScale)));
  }

  beginFrame(alternate: boolean): void {
    this.parity = alternate ? (this.parity + 1) & 1 : 0;
  }

  renderRefraction(pass: SeaPassInput): void {
    const t0 = performance.now();
    // `passesAlternate`: odd frames skip refraction and keep last frame's seabed
    // sample (WATER_V1.passesAlternate) - the flag must NOT be cleared here.
    if (this.parity !== 0) return;
    this.refractionDrawn = false;
    // A gated-off pass must read as FREE. The EMA below only moves when the pass
    // actually runs, so without this decay an inland pose kept reporting the
    // ~50 ms the mirror cost at the last coast pose - the exact number this gate
    // removes, which made the bench row lie. An ALTERNATING frame is not a gate
    // (the pass is on, it just ran on the other frame), so only these two
    // reasons decay.
    this.reach = seaReach(pass.camera, pass.seaLevelM);
    if (!pass.enabled || this.reach === 0) {
      this.refractionMs *= 0.9;
      return;
    }
    this.refractionDrawn = true;
    // PT.9a: label via the camera name, restored after (pass.camera is the
    // game's main camera — a sticky name would swallow the main render's label).
    const prevCamName = pass.camera.name;
    pass.camera.name = 'sea.refr';
    withHidden(pass.scene, pass.hide, () => {
      this.renderer.setRenderTarget(this.sceneTarget as never);
      this.renderer.render(pass.scene, pass.camera);
      this.renderer.setRenderTarget(null);
    });
    pass.camera.name = prevCamName;
    this.refractionCalls = this.renderer.info.render.calls;
    this.refractionTris = this.renderer.info.render.triangles;
    this.refractionMs += (performance.now() - t0 - this.refractionMs) * 0.1;
  }

  renderReflection(pass: SeaPassInput): void {
    const t0 = performance.now();
    // `passesAlternate`: odd frames leave the mirror buffer as it was (one frame
    // old), so the flag stays true and the water keeps sampling valid content.
    if (this.parity !== 1) return;
    this.reflectionDrawn = false;
    // See the refraction note: a gated mirror decays its EMA instead of freezing it.
    const eyeAbove = pass.camera.position.y > pass.seaLevelM;
    this.reach = seaReach(pass.camera, pass.seaLevelM);
    if (!pass.enabled || !eyeAbove || this.reach === 0) {
      this.reflectionMs *= 0.9;
      return;
    }
    this.reflectionDrawn = true;
    this.mirror.update(pass.camera, pass.seaLevelM, this.renderer.coordinateSystem);
    this.mirror.writeTexMatrix(this.uniforms.uReflMatrix.value);

    withHidden(pass.scene, pass.hide, () => {
      // the target clears to alpha 0 = "nothing drawn here", which is what lets
      // the analytic sky back through wherever the mirrored pass left a hole
      this.renderer.getClearColor(this.scratchClearColour);
      const clearAlpha = this.renderer.getClearAlpha();
      this.renderer.setRenderTarget(this.reflTarget as never);
      this.renderer.setClearColor(0x000000, 0);
      const prevMirrorName = this.mirror.camera.name;
      this.mirror.camera.name = 'sea.mirror'; // PT.9a: GPU timer label
      this.renderer.render(pass.scene, this.mirror.camera);
      this.mirror.camera.name = prevMirrorName;
      this.renderer.setRenderTarget(null);
      this.renderer.setClearColor(this.scratchClearColour, clearAlpha);
    });
    this.reflectionCalls = this.renderer.info.render.calls;
    this.reflectionTris = this.renderer.info.render.triangles;
    this.reflectionMs += (performance.now() - t0 - this.reflectionMs) * 0.1;
  }

  info(): SeaBufferInfo {
    return {
      refractionMs: +this.refractionMs.toFixed(3),
      reflectionMs: +this.reflectionMs.toFixed(3),
      refractionDrawn: this.refractionDrawn,
      reflectionDrawn: this.reflectionDrawn,
      reach: this.reach,
      refractionCalls: this.refractionCalls,
      refractionTris: this.refractionTris,
      reflectionCalls: this.reflectionCalls,
      reflectionTris: this.reflectionTris
    };
  }

  dispose(): void {
    this.sceneTarget.dispose();
    this.reflTarget.dispose();
  }
}

export function createSeaBuffers(renderer: THREE.WebGLRenderer | WebGPURenderer): SeaBuffers {
  return new SeaBuffersSystem(renderer);
}

/** The camera-space forward vector, which `water.frag` needs to divide the water
 * column by the view angle (a grazing pixel sees a longer column than the depth
 * difference alone suggests). */
export function cameraForward(camera: THREE.Camera, out: THREE.Vector3 = new THREE.Vector3()): THREE.Vector3 {
  return out.set(0, 0, -1).transformDirection(camera.matrixWorld);
}
