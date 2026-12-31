/* farShadeBake.ts - FAR SHADE F2: one instanced top-down splat of every field crown into a
 * plain RGBA8 shade map. Each tree draws one quad whose half-axes are its crown radius across
 * the sun and R/sy along it; MIN blending against white keeps overlaps at full shade.
 * Inputs: the immutable sorted field instance origins, each site's ground y and crown radius,
 *   and the live U.uSunDir at each rebake. Outputs: farShadeMap.set(...) + one boot log.
 * Invariants: no culling (the bake draws every instance), no depth map, no per-frame tree pass;
 *   ?farShade=0 never installs. Rebake only after a 512 m move or a 0.5 deg sun turn.
 * How to change safely: keep the camera up/coordinateSystem identical to staticForestShadow's
 *   bake kit, or the map's rows end up flipped on WebGPU. createCrownSplat is shared with the
 *   world-anchored vista map (vistaShadeBake.ts), so its map size is an argument, not a config
 *   read; only the fallbacks use REAL_V1.shadow.farShade. */
import * as THREE from 'three';
import { MeshBasicNodeMaterial, type WebGPURenderer } from 'three/webgpu';
import { Fn, attribute, float, length, max, min, normalize, positionGeometry,
  smoothstep, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { REAL_V1 } from '../../config/realism';
import { U } from '../shared/uniforms';
import { urlParam } from '../../core/urlQuery';
import { farShadeMap } from './farShadeMap';
import { SUN_MARGIN_M } from '../scatter/fieldSunCaster';

export interface FarShadeData {
  /** Immutable sorted copy of the field impostor's iOrigin (x, crown-centre y, z). */
  o: Float32Array;
  /** Site ground y, in the same order. */
  g: Float32Array;
  /** World crown radius, in the same order. */
  r: Float32Array;
  /** Immutable sorted iYaw / iScale / iLayer, used by the real sun-depth caster. */
  y: Float32Array;
  s: Float32Array;
  l: Float32Array | null;
}

/** Map/camera size arguments shared by the near map and the world-anchored vista map. */
export interface CrownSplatOpts {
  px: number; halfM: number; minSunY: number; maxStretch: number; edge: number;
}

const N = (v: unknown): Node<'float'> => v as Node<'float'>;

/** Debug A/B arm: `?farShadeOff=dx,dz` shifts either bake's centre in metres, so a shot can
 *  compare two map positions without moving the camera (the real recentre is the same jump
 *  after a 256 m walk). Read once at module load; default 0,0 changes nothing. */
const off = (urlParam('farShadeOff') ?? '').split(',').map(Number);
export const FAR_OFF_X = Number.isFinite(off[0]) ? off[0]! : 0;
export const FAR_OFF_Z = Number.isFinite(off[1]) ? off[1]! : 0;

/** The one far shade texture and the one top-down camera, shared by both bake modes. */
export function farShadeTarget(px: number = REAL_V1.shadow.farShade.px): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(px, px, {
    depthBuffer: false, stencilBuffer: false, format: THREE.RedFormat,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter
  });
}

export function farTopCamera(renderer: THREE.WebGLRenderer | WebGPURenderer,
  cx: number, cz: number, halfM: number = REAL_V1.shadow.farShade.halfM): THREE.OrthographicCamera {
  const cam = new THREE.OrthographicCamera(-halfM, halfM, halfM, -halfM, 1, 20000);
  cam.up.set(0, 0, -1);
  cam.position.set(cx, 10000, cz);
  cam.coordinateSystem = renderer.coordinateSystem;
  cam.lookAt(cx, 0, cz);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  return cam;
}

/** Clear `target` to white and draw `scene` with the top-down `cam` at (cx, cz), restoring
 *  the renderer state. Shared by the near and vista splat bakes. */
export function renderCrownMap(renderer: THREE.WebGLRenderer | WebGPURenderer,
  target: THREE.WebGLRenderTarget, scene: THREE.Scene, cam: THREE.OrthographicCamera,
  cx: number, cz: number): void {
  const prevT = renderer.getRenderTarget(), prevA = renderer.autoClear;
  const prevColor = renderer.getClearColor(new THREE.Color()).clone(), prevA2 = renderer.getClearAlpha();
  renderer.autoClear = false;
  renderer.setClearColor(0xffffff, 1);
  renderer.setRenderTarget(target as never);
  renderer.clear(true, false, false);
  renderer.setClearColor(prevColor, prevA2);
  cam.coordinateSystem = renderer.coordinateSystem;
  cam.position.set(cx, 10000, cz);
  cam.lookAt(cx, 0, cz);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  renderer.render(scene, cam);
  renderer.setRenderTarget(prevT as never);
  renderer.autoClear = prevA;
}

export interface CrownSplat {
  scene: THREE.Scene;
  target: THREE.WebGLRenderTarget;
  setSun(s: THREE.Vector3): void;
}

/** Build the instanced crown-splat scene + target for a given map size. One quad per feed
 *  instance; the ellipse falloff is a fragment varying so overlap stays soft. */
export function createCrownSplat(data: FarShadeData, q: CrownSplatOpts): CrownSplat {
  const n = data.r.length;
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    -1, 0, -1, 1, 0, -1, -1, 0, 1, 1, 0, 1
  ], 3));
  geo.setIndex([0, 1, 2, 2, 1, 3]);
  geo.setAttribute('fC', new THREE.InstancedBufferAttribute(data.o, 3));
  geo.setAttribute('fG', new THREE.InstancedBufferAttribute(data.g, 1));
  geo.setAttribute('fR', new THREE.InstancedBufferAttribute(data.r, 1));
  geo.instanceCount = n;
  const sun = uniform(new THREE.Vector3(0, 1, 0));
  const vLocal = varying(vec2(), 'farShadeLocal');

  const mat = new MeshBasicNodeMaterial({
    // Quad winding faces -Y; the ortho camera looks down from +Y, so both sides must draw.
    side: THREE.DoubleSide,
    depthTest: false, depthWrite: false, transparent: false,
    blending: THREE.CustomBlending, blendEquation: THREE.MinEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.MinEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor
  });
  mat.positionNode = Fn(() => {
    const c = attribute('fC', 'vec3'), g = attribute('fG', 'float'), r = attribute('fR', 'float');
    const sy = max(N(sun.y), float(q.minSunY));
    const a = normalize(vec2(sun.x, sun.z).add(vec2(1e-5, 0)));
    const b = vec2(a.y.negate(), a.x);
    const p = c.xz.sub(vec2(sun.x, sun.z).mul(N(c.y.sub(g)).div(sy)));
    const ra = min(N(r.div(sy)), N(r.mul(q.maxStretch)));
    const l = positionGeometry.xz;
    const world = vec3(
      p.x.add(a.x.mul(l.x).add(b.x.mul(l.y)).mul(ra)), float(0),
      p.y.add(a.y.mul(l.x).add(b.y.mul(l.y)).mul(r))
    );
    // The quad corners are OUTSIDE the ellipse: the falloff must be evaluated per fragment
    // on an interpolated local UV, not at the four vertices (that would bake pure white).
    vLocal.assign(l);
    return world;
  })() as never;
  mat.colorNode = Fn(() => {
    // d >= 1 gives shade 1, MIN against white is a no-op: no discard needed.
    const shade = N(smoothstep(float(q.edge), float(1), length(vLocal)));
    return vec4(shade, shade, shade, float(1));
  })() as never;

  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return {
    scene,
    target: farShadeTarget(q.px),
    setSun: (s: THREE.Vector3): void => {
      sun.value.copy(s);
    }
  };
}

/** Install the rebake on the field mesh's own per-frame hook: no System registration, no
 *  change to a grandfathered file, and the renderer/camera arrive from the hook itself. */
export function installFarShade(imp: THREE.Mesh, data: FarShadeData): void {
  if (urlParam('farShade') === '0') return;
  const q = REAL_V1.shadow.farShade, n = data.r.length;
  const { scene, target, setSun } = createCrownSplat(data, q);
  let cam: THREE.OrthographicCamera | null = null;
  const centre = new THREE.Vector2(Number.NaN, Number.NaN);
  const lastSun = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);
  let dirty = true;

  function bake(renderer: THREE.WebGLRenderer | WebGPURenderer, camera: THREE.Camera): void {
    const eye = camera.position;
    const cx = Math.round((eye.x + FAR_OFF_X) / 64) * 64, cz = Math.round((eye.z + FAR_OFF_Z) / 64) * 64;
    const s = U.uSunDir.value as THREE.Vector3;
    const moved = !Number.isFinite(centre.x) ||
      Math.hypot(eye.x + FAR_OFF_X - centre.x, eye.z + FAR_OFF_Z - centre.y) > q.rebakeMoveM;
    const turned = s.angleTo(lastSun) > q.rebakeSunDeg * Math.PI / 180;
    if (!dirty && !moved && !turned) return;
    centre.set(cx, cz);
    lastSun.copy(s);
    setSun(s);
    const t0 = performance.now();
    cam ??= farTopCamera(renderer, cx, cz);
    renderCrownMap(renderer, target, scene, cam, cx, cz);
    farShadeMap.set(target.texture, new THREE.Vector2(cx - q.halfM, cz - q.halfM),
      q.halfM * 2, REAL_V1.shadow.splitM[2], REAL_V1.shadow.splitM[2] + SUN_MARGIN_M);
    console.info(`[FARSHADE] bake n=${n} ms=${(performance.now() - t0).toFixed(1)} centre=${cx},${cz}`);
    dirty = false;
  }

  // The impostor material already owns this hook (per-draw uniform sync): wrap it, never
  // replace it, or the field's atlas uniforms stop updating.
  const prevHook = imp.onBeforeRender as ((...a: unknown[]) => void) | undefined;
  imp.onBeforeRender = ((...args: unknown[]) => {
    prevHook?.apply(imp, args);
    bake(args[0] as THREE.WebGLRenderer | WebGPURenderer, args[2] as THREE.Camera);
  }) as never;
  dirty = true;
}
