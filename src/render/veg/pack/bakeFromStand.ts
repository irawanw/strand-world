/* bakeFromStand.ts - bake the far impostor atlas from the LIVE stand tree, drawn with its OWN
 * material: the impostor is a screenshot of the tree, not a second, hand-coloured tree.
 * Reference: agargaro/octahedral-impostor createTextureAtlas.ts - the target mesh is rendered per
 * hemi-oct frame with its own material inputs, writing unlit albedo + normal/depth; like the
 * Meep/UE bakers' AO channel we add the crown depth the mesh's shadeTree reads (aux atlas).
 * Inputs: the stand's L0 meshes (?bakepack=sotm&lab=fw&oak=sotm&fwN=1&fwLod=0, WebGL backend),
 *   the stand scale (uTreeScale x record PARAMS), the bounds/radius the runtime proxy box uses.
 * Output: three RGBA8 atlases (albedo, oct normal + depth, crown depth + leaf flag), every texel
 *   premultiplied by MSAA coverage - the layout bakePackAtlas writes and the runtime reads.
 * Invariants: each mesh draws its own record with yaw 0, no lean, base at the origin, keep 1, so
 *   tree-local axes = world axes x scale; live uniforms are shared, never cloned; the renderer
 *   state is restored. tree.frag BAKE_PASS 1/2/3 selects the written value.
 * How to change safely: frames, pivot and depth encoding come from bakePackAtlas.renderFrames
 *   and must stay identical to what the runtime march decodes. */
import { pageSearch } from '../../../core/pageSearch';
import * as THREE from 'three';
import { saveRendererState, restoreRendererState } from '../../shared/rendererState';
import { I } from '../../shared/instLayout';
import { atlasTarget, renderFrames } from './bakePackAtlas';
import { createSharedUniforms } from '../../shared/uniforms';
import { lightFor, updateLightState } from '../../light';
import { SKY_V1 } from '../../../config/sky';

/** Canonical light state - created lazily on the first bake, never at module load (module-scope
 *  creation changed stand readiness on small meshes). The default t=8.4 pose is the reference. */
const BAKE_LIGHT_KEYS = ['uKeyColor', 'uSunDir', 'uCloudLit'] as const;
let bakeLight: ReturnType<typeof createSharedUniforms> | null = null;
function bakeLightBag(): ReturnType<typeof createSharedUniforms> {
  if (!bakeLight) {
    bakeLight = createSharedUniforms();
    updateLightState(8.4 / 24, lightFor(), SKY_V1, 0, bakeLight);
  }
  return bakeLight;
}

export interface StandBakeOpts {
  renderer: THREE.WebGLRenderer;
  meshes: readonly THREE.Mesh[];
  radius: number;
  bounds: readonly number[];
  grid?: number;
  cellPx?: number;
}

export interface StandBakeResult {
  albedo: Uint8Array; normal: Uint8Array; aux: Uint8Array;
  /** DIAGNOSTIC (?bakeLit=1): the mesh's lit colour x 0.5, the reference the impostor relight must reproduce. */
  lit?: Uint8Array;
  width: number; height: number; frames: number; scale: number; meshes: number;
}

/** The leaf LOD in tree.vert reads the viewer distance (uCamXZ): with the viewer within ~30 m
 *  of the tree the stand's L0 crown cards draw 0 px (that band belongs to the hero's leaves).
 *  Measured: crown coverage is identical from 46 m to 1500 m, so the bake views the tree as the
 *  mesh looks at the far hand-off (farBand start ~46 m) - exactly what the impostor replaces. */
const BAKE_VIEW_M = (() => {
  // The bake views the tree from the hand-off distance of the mesh level the impostor replaces;
  // the bake page passes it with the level it pins (?fwLod=<n>&bakeView=<m>). Default: L0 at 46 m.
  const v = typeof location === 'undefined' ? NaN : Number(new URLSearchParams(pageSearch()).get('bakeView'));
  return Number.isFinite(v) && v > 0 ? v : 46;
})();
/** The per-instance attributes of the stand buckets (layout: shared/instLayout). */
const INSTANCED: ReadonlyArray<[string, number, number]> = [
  ['aXZ', 2, I.XZ], ['aCuts', 3, I.CUTS], ['aRotTilt', 4, I.ROT], ['aParams', 3, I.PARAMS],
  ['aBirth', 1, I.BIRTH]
];

const isInstanced = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): boolean =>
  a instanceof THREE.InterleavedBufferAttribute && a.data instanceof THREE.InstancedInterleavedBuffer;

/** The mesh's live record with yaw 0, no lean, base at the world origin, keep 1. */
function bakeRecord(m: THREE.Mesh): Float32Array {
  const attr = m.geometry.getAttribute('aXZ') as THREE.InterleavedBufferAttribute;
  const rec = (attr.data.array as Float32Array).slice(0, I.STRIDE);
  rec.fill(0, I.XZ, I.XZ + 2);
  rec.fill(0, I.CUTS, I.CUTS + 3);
  rec.set([1, 0, 0, 0], I.ROT);
  rec[I.BIRTH] = 1;
  return rec;
}

/** The stand scale: the crown buckets carry it; the WebGL page's wood material carries 1. */
function standScaleOf(meshes: readonly THREE.Mesh[]): number {
  const crown = meshes.find((m) => !!m.geometry.getAttribute('aDepth') && !m.geometry.getAttribute('aMacro'));
  const mat = (crown ?? meshes[0]!).material as THREE.ShaderMaterial;
  return (mat.uniforms.uTreeScale?.value as number | undefined) ?? 1;
}

/** One-tree geometry: the bucket's per-vertex attributes shared, one fresh instance record. */
function oneTreeGeometry(src: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = src.index;
  for (const [name, a] of Object.entries(src.attributes)) if (!isInstanced(a)) geo.setAttribute(name, a);
  return geo;
}

/** A bake twin of one live stand mesh: same geometry and uniforms, BAKE_PASS output. */
function bakeTwin(m: THREE.Mesh, pass: number, treeScale: number): THREE.Mesh {
  const geo = oneTreeGeometry(m.geometry);
  const ib = new THREE.InstancedInterleavedBuffer(bakeRecord(m), I.STRIDE);
  for (const [name, size, offset] of INSTANCED) geo.setAttribute(name, new THREE.InterleavedBufferAttribute(ib, size, offset));
  geo.instanceCount = 1;
  const base = m.material as THREE.ShaderMaterial;
  const mat = base.clone();
  // clone() deep-copies uniform values; a cloned render-target texture (the runtime-baked leaf
  // sprite) has no image, so every leaf failed its cutout. Share the live uniform objects.
  for (const [k, u] of Object.entries(base.uniforms)) mat.uniforms[k] = u;
  mat.customProgramCacheKey = (): string => `${base.customProgramCacheKey()}|bake${pass}`;
  mat.defines = { ...mat.defines, BAKE_PASS: String(pass) };
  mat.uniforms.uBakeF = { value: new THREE.Vector3() };
  mat.uniforms.uBakeEye = { value: new THREE.Vector3() };
  mat.uniforms.uBakeInvR = { value: 1 };
  if (mat.uniforms.uCamXZ) mat.uniforms.uCamXZ = { value: new THREE.Vector2(BAKE_VIEW_M, 0) };
  if (mat.uniforms.uLodDissolve) mat.uniforms.uLodDissolve = { value: 0 };
  if (mat.uniforms.uTreeScale) mat.uniforms.uTreeScale = { value: treeScale };
  // K5 R4: own the light-rig uniforms instead of sharing the live ones. BAKE_PASS 1 is meant to
  // be unlit, yet the atlas was measured to change with ?t while uLeaf/uLeaf3dTex were identical;
  // bisection pinned uKeyColor/uSunDir/uCloudLit. These slots are the canonical t=8.4 values.
  type CV = THREE.Color | THREE.Vector3;
  for (const k of BAKE_LIGHT_KEYS) {
    if (!mat.uniforms[k]) continue;
    const want = bakeLightBag()[k]!.value as CV;
    mat.uniforms[k] = { value: want.clone() };
  }
  // A bake is a still photo: no wind, so two bakes of the same tree are the same atlas. uTime stays
  // live: it is also the reveal clock (vegReveal.glsl), and at 0 every mesh drew 0 px.
  for (const k of ['uWindSpeed', 'uGust']) if (mat.uniforms[k]) mat.uniforms[k] = { value: 0 };
  if (mat.uniforms.uSway) mat.uniforms.uSway = { value: new THREE.Vector3() };
  mat.toneMapped = false;
  const out = new THREE.Mesh(geo, mat);
  out.frustumCulled = false;
  return out;
}

function setBakeFrame(meshes: readonly THREE.Mesh[], f: THREE.Vector3, eye: THREE.Vector3, invR: number): void {
  for (const m of meshes) {
    const un = (m.material as THREE.ShaderMaterial).uniforms;
    (un.uBakeF!.value as THREE.Vector3).copy(f);
    (un.uBakeEye!.value as THREE.Vector3).copy(eye);
    un.uBakeInvR!.value = invR;
  }
}

function disposeTwins(meshes: readonly THREE.Mesh[]): void {
  for (const m of meshes) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
}

/** The frame rig in world metres: radius and pivot scaled by the stand scale. */
function rigFor(meshes: readonly THREE.Mesh[], radius: number, bounds: readonly number[]) {
  const live = meshes.filter((m) => (m.geometry as THREE.InstancedBufferGeometry).instanceCount > 0
    && m.visible && m.material instanceof THREE.ShaderMaterial);
  if (!live.length) throw new Error('bakeFromStand: no live L0 stand mesh (need fwN=1&fwLod=0, WebGL)');
  const treeScale = standScaleOf(live), scale = treeScale * bakeRecord(live[0]!)[I.PARAMS]!;
  const b = bounds, sR = radius * scale, dist = sR * 1.05;
  const centre = new THREE.Vector3(b[0]! + b[3]!, b[1]! + b[4]!, b[2]! + b[5]!).multiplyScalar(0.5 * scale);
  const cam = new THREE.OrthographicCamera(-dist, dist, dist, -dist, 0.01 * scale, dist + sR * 1.5);
  return { live, treeScale, scale, sR, dist, centre, cam };
}

export async function bakeFromStand(o: StandBakeOpts): Promise<StandBakeResult> {
  const grid = o.grid ?? 8, cell = o.cellPx ?? 320, width = grid * cell, height = grid * cell;
  const { live, treeScale, scale, sR, dist, centre, cam } = rigFor(o.meshes, o.radius, o.bounds);
  const renderer = o.renderer, saved = saveRendererState(renderer);
  renderer.setPixelRatio(1);
  const outs: Uint8Array[] = [];
  // K5 R4: the bake twins SHARE the live light-rig uniform objects. BAKE_PASS 1 writes
  // treeAlbedo x vTint x straw, yet the atlas was measured to change with ?t (covered mean RGB
  // 14.05/28.26/3.66 at t=8.4 vs 19.28/32.46/5.98 at t=14.23) while uLeaf/uLeaf3dTex and every
  // albedo uniform stayed byte-identical. Bisection: neutralising any of these three restores the
  // t=8.4 atlas. Mutate the shared VALUES in place (replacing the uniform SLOT broke the program
  // on small meshes), then restore them - the live frame is untouched.
  try {
    const diag = typeof location !== 'undefined' && new URLSearchParams(pageSearch()).get('bakeLit') === '1';
    for (const pass of diag ? [1, 2, 3, 4] : [1, 2, 3]) {
      const scene = new THREE.Scene(), twins = live.map((m) => bakeTwin(m, pass, treeScale));
      for (const m of twins) scene.add(m);
      // A fresh program must be LINKED before it draws: with parallel shader compile three skips
      // a draw whose program is not ready (measured: the same draw gave 0 or 4678 px).
      await renderer.compileAsync(scene, cam);
      const target = atlasTarget(width, height);
      renderer.setRenderTarget(target);
      renderFrames({ renderer, scene, cam, centre, dist, grid, cell }, (f) => setBakeFrame(twins, f, cam.position, 1 / sR));
      const px = new Uint8Array(width * height * 4);
      renderer.readRenderTargetPixels(target, 0, 0, width, height, px);
      outs.push(px);
      target.dispose();
      disposeTwins(twins);
    }
  } finally {
    restoreRendererState(renderer, saved);
  }
  return { albedo: outs[0]!, normal: outs[1]!, aux: outs[2]!, ...(outs[3] ? { lit: outs[3] } : {}),
    width, height, frames: grid, scale, meshes: live.length };
}

/** Readiness probe: covered pixels of each live mesh's albedo twin from one side frame. The stand
 *  materials finish after the meshes appear, so the bake waits until every count is > 0. */
export async function bakeProbe(renderer: THREE.WebGLRenderer, meshes: readonly THREE.Mesh[], radius: number,
  bounds: readonly number[]): Promise<number[]> {
  const { live, treeScale, sR, dist, centre, cam } = rigFor(meshes, radius, bounds);
  const f = new THREE.Vector3(1, 0, 0), size = 256;
  cam.position.copy(centre).addScaledVector(f, dist); cam.up.set(0, 1, 0); cam.lookAt(centre); cam.updateMatrixWorld();
  const target = new THREE.WebGLRenderTarget(size, size), px = new Uint8Array(size * size * 4), counts: number[] = [];
  const saved = saveRendererState(renderer);
  try {
    for (const m of live) {
      const twin = bakeTwin(m, 1, treeScale), scene = new THREE.Scene();
      scene.add(twin);
      setBakeFrame([twin], f, cam.position, 1 / sR);
      await renderer.compileAsync(scene, cam);
      renderer.setRenderTarget(target); renderer.setScissorTest(false); renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false); renderer.setViewport(0, 0, size, size); renderer.render(scene, cam);
      renderer.readRenderTargetPixels(target, 0, 0, size, size, px);
      let c = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i]! > 0) c++;
      counts.push(c);
      disposeTwins([twin]);
    }
  } finally { target.dispose(); restoreRendererState(renderer, saved); }
  return counts;
}
