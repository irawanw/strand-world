/* shadowSystem.ts - the sun's three depth passes (SHADING.md §4, R1 CP1.2).
 * Purpose: every frame, place three orthographic cameras along the sun over three slices of
 * the view frustum (the tested math in cascadeFit.ts) and draw the caster layer into three
 * depth maps. From THIS checkpoint nothing is on that layer and no material samples the maps,
 * so the passes are three clears: what gets built and measured now is the placement, the
 * uniforms, the GPU segment `r:shadow` and the `?dbg=60` cascade bands - all of it must be
 * provable before a single shadow is shaded (CP1.3 adds the receive, CP1.4+ the casters).
 * Inputs: the renderer, the scene, the camera, REAL_V1.shadow, and the sun from U.uSunDir.
 * Outputs: U.uShadow0..2 (depth textures, bound once at creation), U.uShadowVP0..2
 * (SHADOW_BIAS * light viewProj), U.uShadowSplit (splits + blend band), U.uShadowTexel
 * (metres per texel), U.uShadowSizeInv, U.uShadowParams (w = 0 means off), U.uEye.
 * Invariants: the system is constructed only in real mode (config/realism.ts shadowPassesOn),
 * so live mode never allocates a target; the depth textures are bound BEFORE the first frame,
 * so no material ever samples an unbound sampler; every target is cleared once at creation,
 * because an undefined depth buffer reads "occluded" on frame 0; render() always leaves the
 * render target at null, so the main draw goes to the canvas; benchHide(true) skips the
 * passes and forces uShadowParams.w to 0, so a hidden system contributes nothing anywhere.
 * The three cascade entries are structural (the shader indexes cascades 0..2 through three
 * named samplers); every distance, size and bias comes from config. Since CP1.4b a frame owns
 * ONE set of cascades - the set update() fits is the set render() draws (c0 every frame, c1 on
 * even frames and c2 on odd ones when `staggerFar`) - because a depth map and the matrix that
 * looks it up must come from the same frame; fitting a cascade the frame does not draw is
 * exactly what makes a shadow swim.
 * How to change safely: do not move the placement math here - if a shadow lands in the wrong
 * place, fix cascadeFit.ts and its test, not a constant in this file. Keep the frame free of
 * allocation: the material swap reuses one scratch list, and a shadow pass that allocates per
 * frame is a hitch waiting to happen on the 3060. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import type { System } from '../../app/systems';
import { EV, frameRec } from '../../debug/frameRec';
import { REAL_V1, type ShadowTuning } from '../../config/realism';
import { smoothstep } from '../../core/math';
import { realKilled } from '../shared/realDefines';
import { U } from '../shared/uniforms';
import { placeCascade, shadowBiasFor, type CascadePlacement } from './cascadeFit';
import { castersFor, SHADOW_LAYER, type Caster } from './shadowCasters';

/** One cascade: its slice, its map, its camera, and the last fit (reused every frame). */
interface Cascade {
  readonly i: number;
  readonly nearM: number;
  readonly farM: number;
  readonly sizePx: number;
  readonly tex: { value: THREE.Texture };
  readonly vp: { value: THREE.Matrix4 };
  /** WebGLRenderTarget is a RenderTarget subclass; three's WebGPU backend keys on
   *  `isRenderTarget`, so the same class drives both backends (and keeps setRenderTarget's
   *  TS signature happy). */
  readonly target: THREE.WebGLRenderTarget;
  readonly cam: THREE.OrthographicCamera;
  readonly place: CascadePlacement;
}

/** What the caller decides; the rest of a Cascade is built by makeCascade. */
type CascadeSpec = Pick<Cascade, 'i' | 'nearM' | 'farM' | 'sizePx' | 'tex' | 'vp'>;

/** A mesh whose material is temporarily the depth variant, and what to put back. */
interface Saved {
  mesh: THREE.Mesh;
  material: THREE.Material;
}

/** Scratch, so a frame allocates nothing. */
const forward = new THREE.Vector3();

/** One cascade's map + camera, built once, cleared once, and bound into `U` before the
 * first frame (an undefined depth buffer reads "occluded" on frame 0). */
function makeCascade(renderer: THREE.WebGLRenderer | WebGPURenderer, s: CascadeSpec): Cascade {
  const dt = new THREE.DepthTexture(s.sizePx, s.sizePx, THREE.UnsignedIntType);
  // LessEqual + linear filtering turns a plain lookup into hardware PCF once the sampler is
  // declared sampler2DShadow (CP1.3); shadow.pcf = 5 adds the diagonals in the shader.
  // WebGPU consumes the SAME compareFunction through a sampler_comparison (three maps it).
  dt.compareFunction = THREE.LessEqualCompare;
  dt.minFilter = THREE.LinearFilter;
  dt.magFilter = THREE.LinearFilter;
  const target = new THREE.WebGLRenderTarget(s.sizePx, s.sizePx, {
    depthBuffer: true,
    stencilBuffer: false,
    depthTexture: dt
  });
  target.texture.minFilter = THREE.NearestFilter;
  target.texture.generateMipmaps = false;
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  cam.name = `shadow.c${s.i}`; // PT.9a: per-cascade GPU label for the bench timer
  // three's common Renderer swaps this on the first render(); pin it now so the
  // first fit already uses the right depth remap (WebGPU clip Z is [0,1]).
  cam.coordinateSystem = ((renderer as unknown as { coordinateSystem?: THREE.CoordinateSystem })
    .coordinateSystem ?? THREE.WebGLCoordinateSystem) as THREE.CoordinateSystem;
  cam.layers.set(SHADOW_LAYER);
  s.tex.value = dt; // bound before the first frame (Recipe B step 3)
  U.uShadowSizeInv.value.setComponent(s.i, 1 / s.sizePx);
  renderer.setRenderTarget(target);
  renderer.clear(false, true, false);
  return {
    ...s,
    target,
    cam,
    place: {
      center: new THREE.Vector3(),
      radius: 0,
      texelM: 0,
      basis: { right: new THREE.Vector3(), up: new THREE.Vector3() }
    }
  };
}

/** Fit one cascade to this frame's frustum slice and write its two uniforms. The camera sits
 * BACK along the sun (on the far side of the slice from the ground) by the sphere radius plus
 * the caster margin, so the ortho box also holds tall casters standing behind the slice. */
function fitCascade(
  c: Cascade,
  camera: THREE.PerspectiveCamera,
  cfg: ShadowTuning,
  sun: THREE.Vector3
): void {
  placeCascade(
    camera.fov, camera.aspect, camera.position, forward,
    c.nearM, c.farM, sun, c.sizePx, c.place
  );
  c.cam.position.copy(c.place.center).addScaledVector(sun, c.place.radius + cfg.casterMarginM);
  c.cam.up.copy(c.place.basis.up);
  c.cam.lookAt(c.place.center);
  c.cam.left = -c.place.radius;
  c.cam.bottom = -c.place.radius;
  c.cam.right = c.place.radius;
  c.cam.top = c.place.radius;
  c.cam.near = 0;
  c.cam.far = c.place.radius * 2 + cfg.casterMarginM; // the sphere's diameter + margin
  c.cam.updateProjectionMatrix();
  c.cam.updateMatrixWorld(true);
  c.vp.value.copy(shadowBiasFor(c.cam))
    .multiply(c.cam.projectionMatrix)
    .multiply(c.cam.matrixWorldInverse);
  U.uShadowTexel.value.setComponent(c.i, c.place.texelM);
}

/** The uniforms shared by every cascade: the split distances, the blend band, the biases and
 * the strength (w). w = 0 IS the off switch - grazing light (low sun) paints acne and covers
 * nothing, so the term fades out before the maps become useless, and benchHide forces the
 * same zero. */
/** `?shs=` - the planner's shadow-strength shoot arm (TE2, planner 13:26: "shoot 0.65 /
 * 0.8 at the user cam ... I pick with the user"). Read once per boot; absent or
 * unparseable it is the config value, so live and golden cannot see it. */
const SHOOT_STRENGTH = (() => {
  if (typeof location === 'undefined') return null;
  const raw = new URLSearchParams(pageSearch()).get('shs');
  // Absent must stay null: Number(null) is 0, which zeroed every real=1 shadow.
  if (raw === null || raw.trim() === '') return null;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 && v <= 1 ? v : null;
})();

function writeShadowParams(cfg: ShadowTuning, sun: THREE.Vector3, hidden: boolean): void {
  const [s0, s1, s2] = cfg.splitM;
  U.uShadowSplit.value.set(s0, s1, s2, cfg.blendBandM);
  const strength = (SHOOT_STRENGTH ?? cfg.strength) * smoothstep(0, cfg.sunMinY, sun.y);
  U.uShadowParams.value.set(cfg.normalBiasTexels, cfg.depthBias, s2 - cfg.farFadeM,
    hidden ? 0 : strength);
}

/** Swap one caster's meshes onto their depth material (on) or back (off). The mesh list is
 * pulled from the provider every pass, so cells streaming in and out cost nothing here. */
function swapCaster(saved: Saved[], caster: Caster, on: boolean): void {
  if (on) {
    for (const mesh of caster.provider()) {
      const material = mesh.material;
      // A caster is one material per mesh; a multi-material group would need a depth
      // variant per slot, which no caster in this world is.
      if (Array.isArray(material)) continue;
      saved.push({ mesh, material });
      mesh.material = caster.depthFor(material);
      mesh.layers.enable(SHADOW_LAYER);
    }
    return;
  }
  for (const s of saved.splice(0).reverse()) {
    s.mesh.material = s.material;
    s.mesh.layers.disable(SHADOW_LAYER);
  }
}

/** CP1.4b: does cascade `i` draw on a frame of this parity? c0 (0-10 m) every frame - the
 * player's own ground, with the swaying sward heads of CP1.6 in it. c1 (10-40 m) on even
 * frames, c2 (40-160 m) on odd ones: both are seen from 10 m off, where one frame of a
 * stale map is ~2 cm of camera travel at walk speed, under one c1 texel (~3 cm). UE5 does
 * the same with its cached shadow pages, and the rule is a parity test rather than a
 * schedule so a trace shows which frame a cascade last drew on. */
function dueOnParity(parity: number, i: number): boolean {
  return i === 0 || (i === 1 ? parity === 0 : parity === 1);
}

/** The passes: depth-only clear + draw, then the target back to null so the main draw
 * goes to the canvas. Only the depth clear is on: the colour clear belongs to the canvas,
 * and in here we only ever own the depth buffer of a target. */
function drawCascades(
  renderer: THREE.WebGLRenderer | WebGPURenderer,
  scene: THREE.Scene,
  cascades: readonly Cascade[],
  saved: Saved[]
): void {
  // Depth-only clear INSIDE the pass (autoClear with colour/stencil off): on WebGPU a separate
  // renderer.clear() is its own render pass + submit - 0.4 s of a 6 s coast profile for two
  // cascades a frame (fastshot 12-13). WebGLRenderer.render honours the same three flags.
  const was = [renderer.autoClear, renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil] as const;
  renderer.autoClear = true;
  renderer.autoClearColor = false;
  renderer.autoClearDepth = true;
  renderer.autoClearStencil = false;
  for (const c of cascades) {
    for (const caster of castersFor(c.i)) swapCaster(saved, caster, true);
    renderer.setRenderTarget(c.target);
    renderer.render(scene, c.cam);
    for (const caster of castersFor(c.i)) swapCaster(saved, caster, false);
  }
  [renderer.autoClear, renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil] = was;
  renderer.setRenderTarget(null);
}

/** One cascade's last fit, as plain numbers, for `__STRAND.shadowProbe()` (RL1 CP1.3b). */
function fitReport(c: Cascade): Record<string, unknown> {
  return {
    i: c.i,
    camPos: c.cam.position.toArray().map((n) => +n.toFixed(2)),
    near: c.cam.near,
    far: +c.cam.far.toFixed(1),
    halfM: +c.cam.right.toFixed(1),
    center: c.place.center.toArray().map((n) => +n.toFixed(2)),
    radius: +c.place.radius.toFixed(1),
    texelM: +c.place.texelM.toFixed(4)
  };
}

export function createShadowSystem(
  renderer: THREE.WebGLRenderer | WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera
): System {
  const cfg = REAL_V1.shadow;
  // Cascade 0 starts at the near plane; each later one starts where the previous ended.
  const cascades: Cascade[] = [
    { i: 0, nearM: camera.near, farM: cfg.splitM[0], sizePx: cfg.sizePx[0], tex: U.uShadow0, vp: U.uShadowVP0 },
    { i: 1, nearM: cfg.splitM[0], farM: cfg.splitM[1], sizePx: cfg.sizePx[1], tex: U.uShadow1, vp: U.uShadowVP1 },
    { i: 2, nearM: cfg.splitM[1], farM: cfg.splitM[2], sizePx: cfg.sizePx[2], tex: U.uShadow2, vp: U.uShadowVP2 }
  ].map((s) => makeCascade(renderer, s));
  renderer.setRenderTarget(null);

  const saved: Saved[] = [];
  let hidden = false;

  /* CP1.4b: the staggering, and the one rule it lives by - a cascade that skips its draw
   * this frame must skip its FIT too. The lookup matrix (`uShadowVP<i>`) and the depth map
   * are written in two different places and sampled together; if only one of them moves,
   * last frame's shadow is read through this frame's camera and the whole field swims. So
   * there is exactly ONE list per frame, fitted by update() and drawn by render().
   * `?rk=STAGGER` is the attribution arm: a skipped pass has no shader term, so it is a
   * CPU-side kill (`shared/realDefines.ts realKilled`) read once here, at boot. */
  const stagger = cfg.staggerFar && !realKilled('STAGGER');
  let frame = 0;
  // The two alternating sets, built here once: even frames draw c0+c1, odd ones c0+c2.
  const sets: readonly (readonly Cascade[])[] = [0, 1].map(
    (p) => cascades.filter((c) => dueOnParity(p, c.i))
  );
  /** Frame 0 draws all three, so no map is ever sampled before its first draw. */
  const frameSet = (): readonly Cascade[] =>
    !stagger || frame === 0 ? cascades : sets[frame & 1]!;
  let pending: readonly Cascade[] = cascades;

  return {
    name: 'shadow', // -> the GPU segment `r:shadow` (Recipe D step 3)
    update(): void {
      const sun = U.uSunDir.value;
      U.uEye.value.copy(camera.position);
      camera.getWorldDirection(forward);
      pending = frameSet();
      for (const c of pending) fitCascade(c, camera, cfg, sun);
      writeShadowParams(cfg, sun, hidden);
    },
    render(): void {
      if (hidden) return;
      // P2g per-frame column: which cascades THIS frame drew (dueOnParity set).
      for (const c of pending) frameRec.mark(EV.C0 << c.i);
      drawCascades(renderer, scene, pending, saved);
      frame++; // last, so update() and render() name the same frame
    },
    /** CP1.3b dev readback (`__STRAND.shadowProbe`): every cascade's fit as the CPU left it,
     * so a wrong projection separates into "bad fit" vs "fit never reached the draw". */
    shadowFit: () => cascades.map(fitReport),
    benchHide(hide: boolean): void {
      hidden = hide;
      U.uShadowParams.value.w = 0;
    },
    dispose(): void {
      for (const c of cascades) {
        c.target.dispose();
        c.target.depthTexture?.dispose();
      }
    }
  };
}
