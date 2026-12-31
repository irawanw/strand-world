/* forestSystem.ts - FS2: the SI forest inside the game's WebGPU path (?forest=1).
 * Purpose: boot the shared SI pipeline (siBoot) on the game's DEVICE, seat the 282k policy
 * forest on the game's terrain at u1, then each frame encode SI's forest cull/sun/vis + trace
 * into an RGBA16F storage texture and show it through a depth-less fullscreen quad. The WebGL
 * path and ?forest=0 are untouched. Inputs: renderer, scene, camera, config, dem.
 * Outputs: a forest overlay in the same frame three draws. Invariants: no cfg/URL reads inside
 * siBoot/forestModule; all switches are data; the forest texture has alpha=1 only on tree hits.
 * How to change safely: keep the composite alpha mask from the forest ID texture - without it
 * SI would paint its own sky/ground over the game. */
import * as THREE from 'three';
import { MeshBasicNodeMaterial, StorageTexture } from 'three/webgpu';
import { float, texture, uv, vec2 } from 'three/tsl';
import type { System } from '../../app/systems';
import type { Config } from '../../core/config';
import type { DemSource } from '../../world/dem/demMap';
import { gpuDeviceOf, gpuTextureOf } from './gpuTextureOf';
import { createHeightField } from '../../world/height/createField';
import { WATER_V1 } from '../../config/water';
import { U } from '../shared/uniforms';
import { urlParam } from '../../core/urlQuery';
import { forestShadowTsl } from './forestShadowShare';
import { bootSi } from '../../rtlab/si/siBoot';
import { FOREST_CENTRE } from '../../rtlab/scene';
import { FOREST_SHADOW_V1 } from '../../config/forestShadow';
import { hideFromSeaPass } from '../shared/seaPassHidden';
import src0 from '../../rtlab/shaders/si/siMain.wgsl?raw';
import forestSrc0 from '../../rtlab/shaders/si/forestRaster.wgsl?raw';
import forestCullSrc from '../../rtlab/shaders/si/forestCull.wgsl?raw';
import cameraSrc from '../../rtlab/shaders/si/camera.wgsl?raw';
import forestSunSrc from '../../rtlab/shaders/si/forestSun.wgsl?raw';
import impSrc from '../../rtlab/shaders/si/impostor.wgsl?raw';
import impShadeSrc from '../../rtlab/shaders/si/impostorShade.wgsl?raw';
import mipSrc from '../../rtlab/shaders/si/mipTex.wgsl?raw';
import depthToTSrc from './shaders/depthToT.wgsl?raw';
import { slotInstSrc, withSlotN } from '../../rtlab/si/slotShader';

const K = 1, SLOT_N = 4 * K; // SI page default; packed into the forest shaders
const SPAWN: [number, number] = FOREST_CENTRE; // game spawn / user cam u1 / SI forest centre
const FOREST_N = 282442;

const compositeWgsl = `
@group(0) @binding(0) var curTex: texture_2d<f32>;
@group(0) @binding(1) var idTex: texture_2d<u32>;
@group(0) @binding(2) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var terrainT: texture_2d<f32>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let dim = textureDimensions(outTex);
  if (gid.x >= dim.x || gid.y >= dim.y) { return; }
  let p = vec2i(gid.xy);
  let cur = textureLoad(curTex, p, 0);
  let id = textureLoad(idTex, p, 0).r;
  // a = primary-ray distance, 60000 = miss. Host composite keeps only real tree hits.
  let ground = textureLoad(terrainT, p, 0).r;
  // Tree hides hill (drawn over it) and hill hides tree (terrain t < tree t -> skip).
  let hit = id != 0u && cur.a < 60000.0 && (ground <= 0.0 || cur.a < ground);
  // FX3: premultiplied alpha. A miss pixel stores SI sky colour with a = 0; with straight
  // alpha the LinearFilter resample smears that sky rgb into every crown edge. Zero the rgb
  // when a = 0 so filtering can only ever blend real tree colour.
  let a = select(0.0, 1.0, hit);
  textureStore(outTex, p, vec4f(cur.rgb * 2.5 * a, a));
}`;

interface ForestState {
  renderer: THREE.WebGLRenderer | import('three/webgpu').WebGPURenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  device: GPUDevice | null;
  outTex: StorageTexture | null;
  rw: number; rh: number;
  quad: THREE.Mesh | null;
  pipe: GPUComputePipeline | null;
  bind: GPUBindGroup | null;
  rt: THREE.RenderTarget | null;
  shadowTargets: THREE.RenderTarget[];
  terrainT: StorageTexture | null;
  depthPipe: GPUComputePipeline | null;
  depthBind: GPUBindGroup | null;
  depthParams: GPUBuffer | null;
  si: Awaited<ReturnType<typeof bootSi>> | null;
  dbuf: THREE.Vector2;
  fwd: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3;
  quat: THREE.Quaternion;
  err: string | null;
}

/** Async boot: SI pipeline on the game device, then the overlay resources. */
async function bootForest(s: ForestState, renderer: import('three/webgpu').WebGPURenderer,
  scene: THREE.Scene, config: Config, dem: DemSource | null,
  src: string, forestSrc: string): Promise<void> {
  const d = gpuDeviceOf(renderer);
  s.device = d;
  renderer.getDrawingBufferSize(s.dbuf);
  const W = Math.max(1, Math.floor(s.dbuf.x)), H = Math.max(1, Math.floor(s.dbuf.y));
  s.rw = W; s.rh = H;
  const mk = (data: ArrayBufferView, usage: GPUBufferUsageFlags): GPUBuffer => {
    const b = d.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4),
      usage: usage | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(b, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
    return b;
  };
  const height = createHeightField(config.seed, dem?.map ?? null);
  // FS4a: three OWNS the two forest sun depth maps; our SI sun pass writes into their
  // GPUTextures and the terrain TSL material samples the same three textures.
  const fMaps: THREE.DepthTexture[] = [], fTargets: THREE.RenderTarget[] = [];
  for (const size of [FOREST_SHADOW_V1.nearMapPx, FOREST_SHADOW_V1.farMapPx]) { // near, far
    const dt = new THREE.DepthTexture(size, size, THREE.FloatType);
    dt.compareFunction = THREE.LessEqualCompare;
    dt.minFilter = THREE.LinearFilter; dt.magFilter = THREE.LinearFilter;
    const rt = new THREE.RenderTarget(size, size, { depthBuffer: true, depthTexture: dt });
    renderer.initRenderTarget(rt);
    fMaps.push(dt); fTargets.push(rt);
  }
  const gpuMaps: [GPUTexture, GPUTexture] = [gpuTextureOf(renderer, fMaps[0]!), gpuTextureOf(renderer, fMaps[1]!)];
  forestShadowTsl.setMaps(fMaps);
  s.shadowTargets = fTargets;
  const t0 = performance.now();
  const si = await bootSi({ device: d, makeBuffer: mk,
    gpu: { ctx: null as unknown as GPUCanvasContext, format: 'rgba8unorm', hasTs: false },
    globals: () => new Float32Array(18 * 4), sunViewProj: () => new Float32Array(16),
    shaders: { src, forestSrc, forestCullSrc, mipSrc, taa: '', resolve: '', sharpen: '' },
    result: {}, say: (m) => console.log('[FOREST]', m),
    sahDepth: null, forestN: FOREST_N, forestNear: 0,
    slot: urlParam('fslots') !== '0', labTrees: false, motion: false,
    hero: null, raster: true, shadowMap: false,
    camF: [SPAWN[0], 1.7, SPAWN[1], 0, 0, 8.4], lod: 0, meshDist: { small: 12, medium: 12, big: 12 },
    slotK: K, searchM: 17, atlas: 'si', // loadAtlases/mtree fetch absolute /si/ on the 3060 server
    woodForce: urlParam('woodLod') !== null ? Number(urlParam('woodLod')) : 0,
    leafHalve: -1, lamDist: false, lodBias: 0,
    meshIn: 14, meshKeep: 15, live: false, fadeWalk: false,
    naniteView: 0, noShmap: true, fcullpass: urlParam('fcullpass') !== '0',
    fdraw: urlParam('fdraw') !== '0',
    renderW: W, renderH: H, width: W, height: H,
    taaOn: false, sunF: [180, 38], exposure: 1, sharpness: 0.5, debug: 0, hostOutput: true,
    centreXZ: SPAWN, groundY: (x, z) => height.heightAt(x, z), seaLevel: WATER_V1.seaLevelM,
    forestShadowMaps: gpuMaps });
  s.si = si;
  console.log('[FOREST] boot ms', Math.round(performance.now() - t0), 'trees', si.rs.FN);
  const outTex = new StorageTexture(W, H);
  outTex.format = THREE.RGBAFormat; outTex.type = THREE.HalfFloatType;
  outTex.minFilter = THREE.LinearFilter; outTex.magFilter = THREE.LinearFilter;
  outTex.generateMipmaps = false;
  renderer.initTexture(outTex);
  s.outTex = outTex;
  const terrainT = new StorageTexture(W, H);
  terrainT.format = THREE.RedFormat; terrainT.type = THREE.FloatType;
  terrainT.minFilter = THREE.NearestFilter; terrainT.magFilter = THREE.NearestFilter;
  terrainT.generateMipmaps = false;
  renderer.initTexture(terrainT);
  // FX3: the quad blends with ONE / ONE_MINUS_SRC_ALPHA (WebGPU premultipliedAlpha changes
  // only the blend factors, not the shader output), matching the premultiplied outTex above.
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false,
    premultipliedAlpha: true });
  // outTex row 0 = TOP of the SI image (compute textureStore, pixel y down), but the quad's
  // PlaneGeometry uv has v = 0 at the BOTTOM: sample with v flipped or the forest is drawn
  // upside down (trunks above the crowns).
  const texNode = texture(outTex, vec2(uv().x, float(1).sub(uv().y)));
  mat.colorNode = texNode.rgb; mat.opacityNode = texNode.a;
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  quad.frustumCulled = false; quad.renderOrder = 9999; quad.visible = false;
  scene.add(quad); s.quad = quad;
  // X10SEA_R3 R1: this quad is the MAIN camera's screen-space forest image; pasting it
  // into the mirrored/refracted pass drew the main view's trees inside the sea buffers
  // (and frustumCulled=false meant both passes paid for it). Terrain only in a pass.
  hideFromSeaPass(quad, 'subTexel');
  const composite = urlParam('maskkill') === '1'
    ? compositeWgsl.replace('select(0.0, 1.0, hit)', '1.0') : compositeWgsl;
  const module = d.createShaderModule({ code: composite });
  s.pipe = d.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  s.bind = d.createBindGroup({ layout: s.pipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: si.rs.curTexView },
    { binding: 1, resource: si.fIdTex.createView() },
    { binding: 2, resource: gpuTextureOf(renderer, outTex).createView() },
    { binding: 3, resource: gpuTextureOf(renderer, terrainT).createView() }
  ] });
  // FS2b: three's own scene depth -> linear terrain ray distance (depthToT formula).
  const rt = new THREE.RenderTarget(W, H, { depthBuffer: true });
  rt.depthTexture = new THREE.DepthTexture(W, H, THREE.UnsignedIntType);
  rt.depthTexture!.minFilter = THREE.NearestFilter; rt.depthTexture!.magFilter = THREE.NearestFilter;
  renderer.initRenderTarget(rt);
  s.rt = rt; s.terrainT = terrainT;
  const dmod = d.createShaderModule({ code: depthToTSrc });
  s.depthPipe = d.createComputePipeline({ layout: 'auto', compute: { module: dmod, entryPoint: 'main' } });
  s.depthParams = d.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  s.depthBind = d.createBindGroup({ layout: s.depthPipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: s.depthParams } },
    { binding: 1, resource: gpuTextureOf(renderer, rt.depthTexture!).createView() },
    { binding: 2, resource: gpuTextureOf(renderer, terrainT).createView() }
  ] });
  void terrainT;
}

export function createForestSystem(
  renderer: import('three/webgpu').WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  config: Config,
  dem: DemSource | null
): System {
  const s: ForestState = { renderer, scene, camera, device: null, outTex: null, quad: null,
    pipe: null, bind: null, rt: null, shadowTargets: [], terrainT: null, depthPipe: null, depthBind: null, depthParams: null,
    si: null, dbuf: new THREE.Vector2(), fwd: new THREE.Vector3(),
    right: new THREE.Vector3(), up: new THREE.Vector3(), quat: new THREE.Quaternion(), rw: 1, rh: 1, err: null };
  const src = src0.replace('// __CAMERA_FUNCTIONS__', cameraSrc + '\n' + forestSunSrc)
    + '\n' + impSrc + '\n' + impShadeSrc + '\n' + slotInstSrc(SLOT_N);
  const forestSrc = withSlotN(forestSrc0.replace('// __IMPOSTOR_FUNCTIONS__', impSrc)
    .replace('// __CAMERA_FUNCTIONS__', cameraSrc), SLOT_N);

  void bootForest(s, renderer, scene, config, dem, src, forestSrc)
    .catch((e) => { s.err = String((e as Error)?.stack || e).slice(0, 500); console.error('[FOREST] BOOT ERROR', s.err); });

  return {
    name: 'si-forest',
    update(): void { /* camera is read in render; no CPU scene work */ },
    render(): void {
      if (!s.si || !s.device || !s.pipe || !s.bind || !s.quad || !s.outTex || !s.rt || !s.depthPipe || !s.depthBind || !s.depthParams) return;
      const si = s.si, d = s.device;
      camera.getWorldDirection(s.fwd);
      // FX1: the sun direction is the game's live key direction (same vector as globals slot 4).
      // 1) three's own scene depth (the overlay hidden) -> r32float terrain ray distance.
      s.quad.visible = false;
      renderer.setRenderTarget(s.rt);
      const prevCamName = camera.name; camera.name = 'rtForest'; // PT.9a: GPU timer label
      renderer.render(scene, camera);
      camera.name = prevCamName;
      renderer.setRenderTarget(null);
      s.quad.visible = true;
      const prm = new Float32Array(new ArrayBuffer(112));
      const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const inv = vp.clone().invert();
      prm.set(inv.elements, 0);
      prm.set([camera.position.x, camera.position.y, camera.position.z, camera.near], 16);
      prm.set([s.fwd.x, s.fwd.y, s.fwd.z, camera.far], 20);
      new Uint32Array(prm.buffer)[24] = s.rw; new Uint32Array(prm.buffer)[25] = s.rh;
      d.queue.writeBuffer(s.depthParams, 0, prm.buffer as ArrayBuffer);
      const g = globalsFromCamera(s.camera, s.fwd, s.right, s.up, s.rw, s.rh);
      d.queue.writeBuffer(si.rs.bG, 0, g.buffer as ArrayBuffer);
      d.queue.writeBuffer(si.rs.p5ModeBuf, 0, new Uint32Array([1, 0, 0, 0]));
      const enc = d.createCommandEncoder();
      si.forest.encode(enc, { camPos: [s.camera.position.x, s.camera.position.y, s.camera.position.z],
        camBasis: g, W: s.rw, H: s.rh, sunDir: U.uKeyDir.value.toArray() });
      // FX1a: copy the EXACT VPs the sun pass used this frame into terrain TSL.
      const fsun = si.rs.forestSun;
      if (fsun?.nearVP && fsun?.farVP) forestShadowTsl.setCascades(
        new THREE.Matrix4().fromArray(fsun.nearVP), new THREE.Matrix4().fromArray(fsun.farVP),
        urlParam('fshadow') !== '0'); // FS4a kill switch
      const cp = enc.beginComputePass();
      cp.setPipeline(si.rs.pipe); cp.setBindGroup(0, si.rs.bg);
      cp.dispatchWorkgroups(Math.ceil((s.rw) / 8), Math.ceil((s.rh) / 8));
      cp.end();
      const cd = enc.beginComputePass();
      cd.setPipeline(s.depthPipe); cd.setBindGroup(0, s.depthBind);
      cd.dispatchWorkgroups(Math.ceil(s.rw / 8), Math.ceil(s.rh / 8));
      cd.end();
      const cc = enc.beginComputePass();
      cc.setPipeline(s.pipe); cc.setBindGroup(0, s.bind);
      cc.dispatchWorkgroups(Math.ceil((s.rw) / 8), Math.ceil((s.rh) / 8));
      cc.end();
      d.queue.submit([enc.finish()]);
      // Fullscreen quad in front of the camera (depth-less, drawn last).
      const dist = 2;
      s.camera.getWorldDirection(s.fwd);
      const h = 2 * Math.tan(THREE.MathUtils.degToRad(s.camera.fov) / 2) * dist;
      s.quad.position.copy(s.camera.position).addScaledVector(s.fwd, dist);
      // PlaneGeometry's +Z faces the camera when it shares the camera's rotation.
      s.quad.quaternion.copy(s.camera.quaternion);
      s.quad.scale.set(h * s.camera.aspect, h, 1);
      s.quad.visible = true;
    },
    dispose(): void {
      if (s.quad) { scene.remove(s.quad); s.quad.geometry.dispose(); (s.quad.material as THREE.Material).dispose(); }
      s.outTex?.dispose();
    }
  };
}

/** SI Globals: 16 vec4s. Basis comes from THREE's camera matrix, sun from U's light rig. */
function globalsFromCamera(cam: THREE.PerspectiveCamera, fwd: THREE.Vector3,
  right: THREE.Vector3, up: THREE.Vector3, rw: number, rh: number): Float32Array {
  cam.getWorldDirection(fwd);
  right.crossVectors(fwd, THREE.Object3D.DEFAULT_UP).normalize();
  up.crossVectors(right, fwd).normalize();
  const g = new Float32Array(18 * 4);
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
  const sun = U.uKeyDir.value.clone().normalize(); // FS3: the game's light rig, including moon flip
  const set = (o: number, v: number[]): void => { g.set(v, o * 4); };
  set(0, [cam.position.x, cam.position.y, cam.position.z, 0]);
  set(1, [...right.toArray(), tanHalf * cam.aspect]);
  set(2, [...up.toArray(), tanHalf]);
  set(3, [...fwd.toArray(), 2 * tanHalf / Math.max(1, rh)]);
  set(4, [sun.x, sun.y, sun.z, 4.6]);
  set(5, [0, 0, U.uExposure.value, 4]);
  new Uint32Array(g.buffer).set([0, 0, 0, 0], 6 * 4);
  set(7, [12, 100, 24, 4]);
  g.set(g.slice(0, 16), 32);
  set(12, [1, 8000, 0, 0]);
  // FS3: host light rig in the three extra vec4s (SI page leaves them zero).
  const key = U.uKeyColor.value, sky = U.uSkyColor.value, ground = U.uGroundColor.value;
  set(14, [key.r, key.g, key.b, 1]); // hostKey (struct has 14 fields before it)
  set(15, [sky.r, sky.g, sky.b, 0]); // hostSky
  set(16, [ground.r, ground.g, ground.b, 0]); // hostGround
  void rw;
  return g;
}
