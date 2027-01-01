/* farSunBake.ts - real far crown shade: one rare sun depth pass of every field impostor,
 * then one rare resolve into the existing plain far shade texture. The terrain still reads only
 * that texture (four taps); no new per-frame pass, no compare sampler in the terrain shader.
 * Inputs: the immutable sorted field instance arrays, heightAt, and U.uSunDir at each rebake;
 *   createSunBake also takes the map size (halfM, depthPx, planeSeg, px) so the world-anchored
 *   vista map (vistaShadeBake.ts, FLY CP1) shares this exact bake kit at 4 m/px.
 * Outputs: farShadeMap.set(...) / farShadeMap.setVista(...) and one `[FARSUN]` / `[VISTA]`
 *   line per rebake.
 * Invariants: depth target and resolve plane are rebuilt only on a move or a sun turn; the
 *   caster lives in its own scene so no mesh layers are touched. ?farShade=0 never installs.
 * How to change safely: keep the sun/depth bias chain tied to forestShadowTsl and the top-down
 *   row convention (row 0 = world -Z) in one place; only the size arguments vary per map. */
import * as THREE from 'three';
import { forgetDraws } from '../shared/forgetDraws';
import { MeshBasicNodeMaterial, type WebGPURenderer } from 'three/webgpu';
import { Fn, float, positionWorld, step, texture, uniform, vec4 } from 'three/tsl';
import { REAL_V1 } from '../../config/realism';
import { U } from '../shared/uniforms';
import { urlParam } from '../../core/urlQuery';
import { farShadeMap } from './farShadeMap';
import { farShadeTarget, FAR_OFF_X, FAR_OFF_Z } from './farShadeBake';
import type { ShadeFeed } from '../scatter/shadeFeed';
import { SUN_MARGIN_M } from '../scatter/fieldSunCaster';
import { forestShadowTsl, cascadeBias } from '../rtHybrid/forestShadowShare';
import { lightBasis } from './cascadeFit';

type Renderer = THREE.WebGLRenderer | WebGPURenderer;
type Attr = THREE.InstancedBufferAttribute;

/** Map dimensions shared by the near real bake and the world-anchored vista real bake.
 *  The caller seats the plane itself, a slice at a time (seat), before a bake at a new centre. */
export interface SunMapSize {
  halfM: number; depthPx: number; planeSeg: number; px: number;
  /** most casters drawn; absent = the whole forest */
  casters?: number;
}

export interface SunBakeStats {
  casters: number; depthMs: number; resolveMs: number;
}

export interface SunCrownBake {
  target: THREE.WebGLRenderTarget;
  /** Draw every caster inside [cx-halfM, cx+halfM] x [cz-halfM, cz+halfM] from sun `s`. */
  bake(renderer: Renderer, cx: number, cz: number, s: THREE.Vector3): SunBakeStats;
  /** Seat the receiving plane's vertices from..to round a centre; true when all are. */
  seat(cx: number, cz: number, from: number, to: number): boolean;
}

interface Passes {
  size: SunMapSize; feed: ShadeFeed; heightAt: (x: number, z: number) => number;
  aO: Attr; aY: Attr; aS: Attr; aL: Attr; geo: THREE.InstancedBufferGeometry;
  depthTarget: THREE.WebGLRenderTarget; depthScene: THREE.Scene; sunCam: THREE.OrthographicCamera;
  planeGeo: THREE.PlaneGeometry; planeScene: THREE.Scene; target: THREE.WebGLRenderTarget;
  farVp: { value: THREE.Matrix4 }; farBias: { value: number };
  local: Float32Array;
}

/** Fit the sun ortho box to the 8 corners of the bake square, snapped to whole texels. */
function fitSunCam(cam: THREE.OrthographicCamera, p: Passes, cx: number, cz: number,
  lo: number, hi: number, sun: THREE.Vector3): THREE.Matrix4 {
  const h = p.size.halfM, dim = p.size.depthPx, mid = (lo + hi) * 0.5;
  cam.position.set(cx, mid, cz).addScaledVector(sun, 3000);
  cam.up.copy(lightBasis(sun, { right: new THREE.Vector3(), up: new THREE.Vector3() }).up);
  cam.lookAt(cx, mid, cz);
  cam.updateMatrixWorld();
  cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
  let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity, near = Infinity, far = -Infinity;
  const q = new THREE.Vector3();
  for (const x of [cx - h, cx + h]) for (const y of [lo, hi]) for (const z of [cz - h, cz + h]) {
    q.set(x, y, z).applyMatrix4(cam.matrixWorldInverse);
    a = Math.min(a, q.x); b = Math.max(b, q.x);
    c = Math.min(c, q.y); d = Math.max(d, q.y);
    near = Math.min(near, -q.z); far = Math.max(far, -q.z);
  }
  const texel = (b - a) / dim;
  cam.left = Math.floor(a / texel) * texel; cam.right = cam.left + texel * dim;
  cam.bottom = Math.floor(c / texel) * texel; cam.top = cam.bottom + texel * dim;
  cam.near = Math.max(1, near - 10); cam.far = far + 10;
  cam.updateProjectionMatrix();
  return new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
}

function fillCasters(p: Passes, cx: number, cz: number): number {
  const of = (a: Attr): Float32Array => a.array as Float32Array;
  const n = p.feed.fill({ o: of(p.aO), y: of(p.aY), s: of(p.aS), l: of(p.aL) }, cx, cz, p.size.halfM + 60);
  for (const a of [p.aO, p.aY, p.aS, p.aL]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
  return p.geo.instanceCount = n;
}

/** Terrain height range under the square on a coarse grid (33x33 across 16 km still catches
 *  meso relief; the crown margin keeps tops inside the sun frustum). */
function heightRange(p: Passes, cx: number, cz: number): [number, number] {
  let lo = Infinity, hi = -Infinity;
  const n = 32, h = p.size.halfM;
  for (let ix = 0; ix <= n; ix++) for (let iz = 0; iz <= n; iz++) {
    const y = p.heightAt(cx - h + (2 * h * ix) / n, cz - h + (2 * h * iz) / n);
    lo = Math.min(lo, y); hi = Math.max(hi, y);
  }
  return [lo, hi];
}

function drawDepth(p: Passes, renderer: Renderer, cx: number, cz: number, s: THREE.Vector3): THREE.Matrix4 {
  const [lo, hi] = heightRange(p, cx, cz);
  p.sunCam.coordinateSystem = renderer.coordinateSystem;
  const vp = fitSunCam(p.sunCam, p, cx, cz, lo - 5, hi + 70, s);
  const prevT = renderer.getRenderTarget(), prevA = renderer.autoClear;
  renderer.autoClear = false;
  renderer.setRenderTarget(p.depthTarget as never);
  renderer.clear(true, true, false);
  renderer.render(p.depthScene, p.sunCam);
  renderer.setRenderTarget(prevT as never);
  renderer.autoClear = prevA;
  return vp;
}

/** Seat plane vertices `from`..`to` on the ground; true once the last one is. */
function seatPlane(p: Passes, cx: number, cz: number, from = 0, to = Infinity): boolean {
  const pos = p.planeGeo.attributes.position as THREE.BufferAttribute;
  for (let i = from; i < Math.min(to, pos.count); i++) {
    const x = cx + p.local[i * 2]!, z = cz + p.local[i * 2 + 1]!;
    pos.setXYZ(i, x, p.heightAt(x, z) + 0.05, z);
  }
  if (to < pos.count) return false;
  pos.needsUpdate = true;
  p.planeGeo.computeBoundingSphere();
  return true;
}

function bindVp(p: Passes, vp: THREE.Matrix4): void {
  p.farVp.value.copy(vp);
  p.farBias.value = cascadeBias(vp, p.size.depthPx);
}

function resolve(p: Passes, renderer: Renderer, cx: number, cz: number, prevColor: THREE.Color,
  prevAlpha: number, prevT: ReturnType<Renderer['getRenderTarget']>, prevA: boolean): void {
  const cam = new THREE.OrthographicCamera(-p.size.halfM, p.size.halfM, p.size.halfM, -p.size.halfM, 1, 20000);
  cam.coordinateSystem = renderer.coordinateSystem;
  cam.position.set(cx, 10000, cz);
  cam.up.set(0, 0, -1);
  cam.lookAt(cx, 0, cz);
  cam.updateMatrixWorld(); cam.updateProjectionMatrix();
  renderer.autoClear = false;
  renderer.setClearColor(0xffffff, 1);
  renderer.setRenderTarget(p.target as never);
  renderer.clear(true, false, false);
  renderer.setClearColor(prevColor, prevAlpha);
  renderer.render(p.planeScene, cam);
  renderer.setRenderTarget(prevT as never);
  renderer.autoClear = prevA;
}

/** Build the real sun-depth + resolve-plane bake kit for one map size. */
export async function createSunBake(imp: THREE.Mesh, feed: ShadeFeed,
  heightAt: (x: number, z: number) => number, size: SunMapSize): Promise<SunCrownBake> {
  const n = size.casters ?? feed.cap;
  const src = imp.geometry as THREE.InstancedBufferGeometry;
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = src.index;
  for (const [name, a] of Object.entries(src.attributes))
    if (!(a as Attr).isInstancedBufferAttribute) geo.setAttribute(name, a);
  const aO = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3), aY = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
  const aS = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
  geo.setAttribute('iOrigin', aO); geo.setAttribute('iYaw', aY); geo.setAttribute('iScale', aS);
  const aL = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
  geo.setAttribute('iLayer', aL);
  geo.instanceCount = 0;
  const { impostorSunMaterial } = await import('../veg/pack/impostorMaterialTsl');
  const { material, sync } = impostorSunMaterial((imp.material as THREE.ShaderMaterial).uniforms);
  const caster = new THREE.Mesh(geo, material);
  caster.frustumCulled = false;
  caster.onBeforeRender = () => sync();
  const depthScene = new THREE.Scene();
  depthScene.add(caster);
  const dt = new THREE.DepthTexture(size.depthPx, size.depthPx, THREE.UnsignedIntType);
  dt.compareFunction = THREE.LessEqualCompare;
  dt.minFilter = THREE.LinearFilter; dt.magFilter = THREE.LinearFilter;
  const depthTarget = new THREE.WebGLRenderTarget(size.depthPx, size.depthPx,
    { depthBuffer: true, stencilBuffer: false, depthTexture: dt });

  const farTex = texture(dt), farVp = uniform(new THREE.Matrix4());
  const farBias = uniform(0), farTexel = uniform(1 / size.depthPx);
  const dbg = urlParam('farShadeDbg') === '2';
  const mat = new MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  mat.colorNode = Fn(() => {
    if (dbg) {
      const c = farVp.mul(vec4(positionWorld, 1)), pp = c.xyz.div(c.w), uv = pp.xy.mul(0.5).add(0.5);
      const inside = step(float(0), uv.x).mul(step(uv.x, float(1)))
        .mul(step(float(0), uv.y)).mul(step(uv.y, float(1)));
      return vec4(pp.z, inside, uv.x, 1);
    }
    const lit = forestShadowTsl.sample(farTex, farVp, farBias, farTexel, positionWorld).lit;
    return vec4(lit, lit, lit, 1);
  })() as never;
  const planeGeo = new THREE.PlaneGeometry(size.halfM * 2, size.halfM * 2, size.planeSeg, size.planeSeg);
  planeGeo.rotateX(-Math.PI / 2);
  const pv0 = planeGeo.attributes.position as THREE.BufferAttribute;
  const local = new Float32Array(pv0.count * 2);
  for (let i = 0; i < pv0.count; i++) {
    local[i * 2] = pv0.getX(i); local[i * 2 + 1] = pv0.getZ(i);
  }
  const plane = new THREE.Mesh(planeGeo, mat);
  plane.frustumCulled = false;
  const planeScene = new THREE.Scene();
  planeScene.add(plane);
  const p: Passes = { size, feed, heightAt, aO, aY, aS, aL, geo, depthTarget, depthScene,
    sunCam: new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 4000), planeGeo, planeScene,
    target: farShadeTarget(size.px), farVp, farBias, local };
  imp.geometry.addEventListener('dispose', () => {
    forgetDraws(caster, plane);
    for (const d of [geo, material, depthTarget, dt, planeGeo, mat, p.target]) d.dispose();
  });

  return {
    target: p.target,
    seat: (cx, cz, from, to) => seatPlane(p, cx, cz, from, to),
    bake(renderer: Renderer, cx: number, cz: number, s: THREE.Vector3): SunBakeStats {
      const t0 = performance.now(), casters = fillCasters(p, cx, cz);
      const prevColor = renderer.getClearColor(new THREE.Color()).clone(), prevAlpha = renderer.getClearAlpha();
      const prevT = renderer.getRenderTarget(), prevA = renderer.autoClear;
      const vp = drawDepth(p, renderer, cx, cz, s);
      const t1 = performance.now();
      bindVp(p, vp);
      resolve(p, renderer, cx, cz, prevColor, prevAlpha, prevT, prevA);
      return { casters, depthMs: t1 - t0, resolveMs: performance.now() - t1 };
    }
  };
}

/** Ground heights read per frame while a map's plane moves: about 1 ms. */
export const SEAT_STEP = 1500;
/** Room for the casters of the 2 km near square. */
const NEAR_CASTERS = 60_000;

/** Install the near map's real bake on the field mesh's per-frame hook. */
export async function installFarSunBake(imp: THREE.Mesh, feed: ShadeFeed,
  heightAt: (x: number, z: number) => number): Promise<void> {
  if (urlParam('farShade') === '0') return;
  const q = REAL_V1.shadow.farShade;
  const kit = await createSunBake(imp, feed, heightAt,
    { casters: NEAR_CASTERS, halfM: q.halfM, depthPx: q.depthPx, planeSeg: q.planeSeg, px: q.px });
  const centre = new THREE.Vector2(Number.NaN, Number.NaN);
  const lastSun = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);
  let dirty = true, seat = -1, step = Infinity; // seat >= 0: the plane is on its way to `centre`

  function bake(renderer: Renderer, camera: THREE.Camera): void {
    const eye = camera.position, s = U.uSunDir.value as THREE.Vector3;
    const cx = Math.round((eye.x + FAR_OFF_X) / 64) * 64, cz = Math.round((eye.z + FAR_OFF_Z) / 64) * 64;
    const moved = !Number.isFinite(centre.x) ||
      Math.hypot(eye.x + FAR_OFF_X - centre.x, eye.z + FAR_OFF_Z - centre.y) > q.rebakeMoveM;
    if (seat < 0 && moved) { seat = 0; centre.set(cx, cz); }
    if (seat >= 0) { // the old map stands, where it was, until the new one is drawn
      const done = kit.seat(centre.x, centre.y, seat, seat + step);
      seat += step;
      if (!done) return;
      seat = -1; step = SEAT_STEP; // the first bake is behind the loading screen, in one go
    } else if (!dirty && s.angleTo(lastSun) <= q.rebakeSunDeg * Math.PI / 180) return;
    lastSun.copy(s);
    const st = kit.bake(renderer, centre.x, centre.y, s);
    farShadeMap.set(kit.target.texture, new THREE.Vector2(centre.x - q.halfM, centre.y - q.halfM),
      q.halfM * 2, REAL_V1.shadow.splitM[2], REAL_V1.shadow.splitM[2] + SUN_MARGIN_M);
    console.info(`[FARSUN] casters=${st.casters} depth ms=${st.depthMs.toFixed(1)} ` +
      `resolve ms=${st.resolveMs.toFixed(1)}`);
    dirty = false;
  }

  const prevHook = imp.onBeforeRender as ((...a: unknown[]) => void) | undefined;
  imp.onBeforeRender = ((...args: unknown[]) => {
    prevHook?.apply(imp, args);
    bake(args[0] as Renderer, args[2] as THREE.Camera);
  }) as never;
  dirty = true;
}
