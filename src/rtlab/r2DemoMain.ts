/* r2DemoMain.ts - forest demo (playbook D2): policy tree placement, 3 atlas variants,
 * per-tree yaw/scale/tint, march on raster front ids. No ground/light yet (D4/D5).
 */
import * as THREE from 'three';
import { initGpu, GpuTimer, type RtGpu } from './gpu';
import { makeCam, project } from './camMath';
import { makePolicyScene, hash3 } from './scene';
import { loadAtlasTex, type AtlasTex } from './atlasTex';
const groundUrl = `${import.meta.env.BASE_URL}ground.webp`;
import { readAccPlate } from './readPlate';
import { makeRasterPeels, makeCubeGeom, makeAccumulator, flightControls, present, type Pose } from './r2Raster';
import commonSrc from './shaders/common.wgsl?raw';
import marchSrc from './shaders/marchDemo.wgsl?raw';
import visSrc from './shaders/visMarch.wgsl?raw';
import sunDepthSrc from './shaders/sunDepth.wgsl?raw';
import taaSrc from './shaders/taaDemo.wgsl?raw';

const q = new URLSearchParams(location.search);
let W = Number(q.get('w') || 960), H = Number(q.get('h') || 540);
// SI0 harness: ?frames=N is the SI still-capture count (accumulator running average). It
// wins over ?accum; with neither present the value is the historical 8, so the default
// demo image is unchanged. Every new flag below is opt-in.
const ACCUM = Number(q.get('frames') || q.get('accum') || 8);
const CAM = q.get('cam') || 'aerial';
const SCENE = q.get('scene') || 'forest';   // 'gallery' = SI World::gallery (oak row, flat ground)
const VIEWS = q.get('views');               // 'x,h,z,yaw,pitch[,lod,debug][,name];...'
const SUNFLAG = q.get('sun');               // 'az,el' in DEGREES (SI --sun)
let DEBUG = Number(q.get('debug') || 0);    // SI debug numbering (2/3 emitted by marchDemo.wgsl)
const LOD = Number(q.get('lod') || 0);      // 0 = all impostor (the only mode at SI0)
const BAND = Number(q.get('band') || 0);    // SI --lod-band (plumbing at SI0)

/** SI --sun: az/el degrees -> direction (main.rs 636). Absent keeps the demo's historical
 *  (0.4,0.8,-0.45), so every existing plate is byte-identical. */
const SUN_DIR = (() => {
  const p = SUNFLAG?.split(',').map(Number) ?? [];
  if (p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])) {
    const az = p[0]! * Math.PI / 180, el = p[1]! * Math.PI / 180;
    return new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)).normalize();
  }
  return new THREE.Vector3(0.4, 0.8, -0.45).normalize();
})();
const PLAY = q.get('play') === '1';
const STABLE = q.get('stable') === '1'; // D7: deterministic while moving
const NOSHADOW = q.get('noshadow') === '1'; // B2 bisect
const SHV1 = q.get('shv0') !== '1';          // CP1: sun-shadow map default; ?shv0=1 = cover-map fallback
const CONTACT = q.get('contact');            // FIX10 step 3: 'variant,scale' single-tree test
const LOD0 = q.get('lod0') === '1';          // FIX10 step 4: force mip 0
const ALB0 = q.get('alb0') === '1';          // FIX10: force albedo mip 0
const DBGSUN = Number(q.get('dbgsun') || 0); // CP1: 1 map, 2 sunUV, 3 sign, 4 identity, 5 raw scatter
const SUNSIGN = q.get('sunsign') === '1';
const SUNVIEW = q.get('sunview') === '1'; // SHV1e: main camera = sun ortho (identity test)
const SUN_RES = 1024;
const SUN_HALF = 100;
// 11-20 far cascade: real tree shadows to 1 km so the lit/shadowed look does not change at the
// 100 m near-map edge (the light/dark green line the user saw). Re-rendered only when its snapped
// target moves a texel. SmartImposter traces shadows to 1e4 m; this is our raster equivalent.
const SUN2_RES = 2048, SUN2_HALF = 1000, SUN2_BACK = 2000, SUN2_FAR = 4000;
const TAA = PLAY && q.get('taa') !== '0';     // SmartImposter port: stochastic frames + taa.comp (?taa=0 = old deterministic)
const DBGMASK = q.get('dbgmask') === '1';    // B2: output tree-hit mask
const CAMS: Record<string, [number, number, number, number, number]> = {
  edge: [0, 2, 70, 0, 0], canopy: [0, 30, 70, 0, -0.3],
  aerial: [0, 110, 60, 0, -1.25], clearing: [0, 2, -40, 0, 0]
};
// X3 gate: ?pose=x,y,z,yaw,pitch overrides the preset so the 3060 runner can fly a path.
const POSE: [number, number, number, number, number] = q.get('pose')
  ? (q.get('pose')!.split(',').map(Number) as unknown as [number, number, number, number, number])
  : (CAMS[CAM] ?? CAMS.aerial!);
const result: Record<string, unknown> = { done: false };
(window as unknown as Record<string, unknown>).__RT = result;
// SI0 harness: echo the parsed flags back so the 3060 runner can assert what it asked for.
result.harness = { scene: SCENE, lod: LOD, band: BAND, debug: DEBUG, sun: SUNFLAG, frames: ACCUM, views: VIEWS };
function fail(e: unknown): void {
  const msg = String((e as Error)?.message || e) + ' [gpu=' + typeof navigator.gpu + ' secure=' + isSecureContext + ']';
  Object.assign(result, { done: true, error: String((e as Error)?.stack || e).slice(0, 600) });
  const el = document.getElementById('hud');
  if (el) el.textContent = `DEMO FAILED: ${msg}\nNeeds WebGPU: Chrome/Edge 113+; about:gpu to check.`;
  console.error('[r2demo]', e);
}
interface PackInfo { bounds: number[]; R: number; centre: number[]; grid: number; px: number;
  premultiplied: boolean; mips: string; bakeCommit: string; depth?: string }
let packs: PackInfo[] = [];

/** Policy trees -> bake-cube boxes + per-instance yaw/scale/variant/tint. */
function makeScene(packsIn: PackInfo[]): { boxes: Float32Array; insts: Float32Array; imps: Float32Array } {
  packs = packsIn;
  const policy = makePolicyScene(0, 0);
  const n = CONTACT ? 1 : policy.counts.tree!;
  const boxes = new Float32Array(n * 8), insts = new Float32Array(n * 8), u32 = new Uint32Array(boxes.buffer);
  // Inst.variant is a u32 in every shader: write it through a u32 view. Writing the float 1.0/2.0
  // gave bit patterns 0x3F800000/0x40000000 -> imps[]/atlas index out of range for variants 1-2
  // (wrong R -> crown drawn shrunk in its box = the 'flying' small trees, 11-20).
  const instU = new Uint32Array(insts.buffer);
  const imps = new Float32Array(3 * 8);
  for (let v = 0; v < 3; v++) {
    const o = v * 8;
    imps.set([0, packs[v]!.R * 0.9, 0, packs[v]!.R, packs[v]!.grid, packs[v]!.px, 0, 0], o);
  }
  const check = { baseErr: 0, heightErr: 0 };
  if (CONTACT) {
    const [vs, ss] = CONTACT.split(',').map(Number);
    const v = vs!, b = packs[v!]!.bounds, bb = packs[v!]!.bounds;
    const R = packs[v!]!.R, sc = ss!, gy = 0;
    const bcx = (b[0]! + b[3]!) * 0.5, bcy = (b[1]! + b[4]!) * 0.5, bcz = (b[2]! + b[5]!) * 0.5;
    const cx = bcx * sc, cz = bcz * sc, cy = gy + bcy * sc, half = 1.05 * R * sc;
    boxes.set([cx - half, cy - half, cz - half], 0); u32[3] = 0;
    boxes.set([cx + half, cy + half, cz + half], 4);
    insts.set([0, sc, 0, 0, 1, 1, 1, 0], 0); instU[2] = v!;
    void bb;
    result.contact = { v: v!, scale: sc, boxCentreY: cy, baseY: cy - bcy * sc, R };
    return { boxes, insts, imps };
  }
  for (let i = 0; i < n; i++) {
    const s = policy.box.subarray(i * 8, i * 8 + 8);
    const x = (s[0]! + s[4]!) * 0.5, z = (s[2]! + s[6]!) * 0.5, h = s[5]! - s[1]!;
    const variant = Math.min(2, Math.floor(hash3(i, 0, 31) * 3));
    const b = packs[variant]!.bounds, R = packs[variant]!.R;
    const yaw = hash3(i, 0, 33) * 6.283185;
    const k = 0.85 + hash3(i, 0, 32) * 0.3;
    const scale = k * h / (b[4]! - b[1]!);
    const gy = 0;
    // §5.10 step 2: box centre = WORLD position of the meta-bbox centre (the point the
    // current baker moves to the atlas frame centre). One centre rule in march+vis+shadow.
    const bcx = (b[0]! + b[3]!) * 0.5, bcy = (b[1]! + b[4]!) * 0.5, bcz = (b[2]! + b[5]!) * 0.5;
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    const cx = x + (c * bcx + sn * bcz) * scale;
    const cz = z + (-sn * bcx + c * bcz) * scale;
    const cy = gy + bcy * scale;
    const half = 1.05 * R * scale;
    const o = i * 8;
    boxes.set([cx - half, cy - half, cz - half], o); u32[o + 3] = i;
    boxes.set([cx + half, cy + half, cz + half], o + 4);
    const t = 0.85 + hash3(i, 0, 34) * 0.3;
    insts.set([yaw, scale, 0, 0, t, t * 0.98, t * 0.92, 0], o); instU[o + 2] = variant;
    check.baseErr = Math.max(check.baseErr, Math.abs(cy - bcy * scale - gy));
    check.heightErr = Math.max(check.heightErr, Math.abs(scale * (b[4]! - b[1]!) / h - 1));
  }
  console.info('[X1] baseErr', check.baseErr.toFixed(4), 'heightErr', check.heightErr.toFixed(4));
  result.x1 = check;
  return { boxes, insts, imps };
}

/** SI0 harness: World::gallery - every available oak variant in a row on flat ground
 *  (y = 0), 1.5 m gaps, no tint. Only built when ?scene=gallery; the forest path above is
 *  untouched. The u32 Inst.variant still goes through a Uint32Array view (§5.13 FLY-FIX). */
function makeGalleryScene(packsIn: PackInfo[]): { boxes: Float32Array; insts: Float32Array; imps: Float32Array } {
  packs = packsIn;
  const n = packsIn.length;
  const boxes = new Float32Array(n * 8), insts = new Float32Array(n * 8);
  const u32 = new Uint32Array(boxes.buffer), instU = new Uint32Array(insts.buffer);
  const imps = new Float32Array(3 * 8);
  for (let v = 0; v < 3; v++) {
    const o = v * 8;
    imps.set([0, packs[v]!.R * 0.9, 0, packs[v]!.R, packs[v]!.grid, packs[v]!.px, 0, 0], o);
  }
  const half = packsIn.map((pk) => 1.05 * pk.R);
  const span = half.reduce((a, b) => a + 2 * b, 0) + (n - 1) * 1.5;
  let cursor = -span / 2;
  const centres: number[] = [];
  for (let i = 0; i < n; i++) {
    const b = packsIn[i]!.bounds;
    const cx = cursor + half[i]!, cy = (b[1]! + b[4]!) * 0.5; // bbox centre, flat ground, scale 1
    cursor += 2 * half[i]! + 1.5;
    const o = i * 8;
    boxes.set([cx - half[i]!, cy - half[i]!, -half[i]!], o); u32[o + 3] = i;
    boxes.set([cx + half[i]!, cy + half[i]!, half[i]!], o + 4);
    insts.set([0, 1, 0, 0, 1, 1, 1, 0], o); instU[o + 2] = i; // variant i, written as u32
    centres.push(cx);
  }
  result.scene = { type: 'gallery', variants: n, gapM: 1.5, centres };
  return { boxes, insts, imps };
}


/** CPU crown-cover splat: one disc per crown, offset along the sun direction (playbook D6). */
function makeCoverMap(boxes: Float32Array): Uint8Array {
  const N = 1024, cover = new Uint8Array(N * N);
  const toTex = (v: number): number => Math.round((v + 2000) / 4000 * (N - 1));
  for (let i = 0; i < boxes.length / 8; i++) {
    const o = i * 8;
    const x = (boxes[o]! + boxes[o + 4]!) * 0.5, z = (boxes[o + 2]! + boxes[o + 6]!) * 0.5;
    const half = (boxes[o + 4]! - boxes[o]!) * 0.5, h = half * 2;
    const sx = x - 0.5 * h, sz = z + 0.5625 * h; // -sun.xz / sun.y * height
    const r = Math.max(1, Math.round(0.8 * half / 4000 * N));
    const cx = toTex(sx), cz = toTex(sz);
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dz * dz > r * r) continue;
      const px = cx + dx, pz = cz + dz;
      if (px < 0 || px >= N || pz < 0 || pz >= N) continue;
      const k = pz * N + px;
      cover[k] = Math.max(cover[k]!, 255);
    }
  }
  return cover;
}

/** SHV1e/CP1: one source of truth for the sun ortho matrices (shared by main cam + shadow pass).
 *  CP1: snap the target to whole map texels in the sun image plane so a moving camera cannot make
 *  the shadow texels shimmer; no per-frame sun-direction jitter (it rotates the basis and defeats
 *  the snap). The image-plane axes depend only on the (fixed) sun direction, not on the target. */
function makeSunVP(sunPos: Float32Array, sunFwd: Float32Array, half = SUN_HALF, res = SUN_RES, back = 180, far = 400): {
  vp: THREE.Matrix4; invVp: THREE.Matrix4; dir: THREE.Vector3; origin: THREE.Vector3
} {
  const sd = SUN_DIR; // SI --sun override; default is the historical (0.4,0.8,-0.45)
  const target = new THREE.Vector3(sunPos[0]! + sunFwd[0]!*40, 0, sunPos[2]! + sunFwd[2]!*40);
  const right = new THREE.Vector3().crossVectors(sd, new THREE.Vector3(0,1,0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, sd).normalize();
  const texel = 2 * half / res; // snap to whole map texels
  const tr = target.dot(right), tu = target.dot(up);
  target.addScaledVector(right, Math.round(tr / texel) * texel - tr);
  target.addScaledVector(up, Math.round(tu / texel) * texel - tu);
  const oc = new THREE.OrthographicCamera(-half,half,half,-half,1,far);
  oc.position.copy(target).addScaledVector(sd,back); oc.up.set(0,1,0); oc.lookAt(target); oc.updateMatrixWorld();
  const P = new THREE.Matrix4().makeOrthographic(-half,half,half,-half,1,far,THREE.WebGPUCoordinateSystem);
  const vp = P.multiply(oc.matrixWorldInverse);
  return { vp, invVp: vp.clone().invert(), dir: sd.clone().negate(), origin: oc.position.clone() };
}

interface Pipes {
  n: number; vbuf: GPUBuffer; ibuf: GPUBuffer; accBuf: GPUBuffer; flagsBuf: GPUBuffer; missBuf: GPUBuffer;
  id0Tex: GPUTexture; id1Tex: GPUTexture; tTex: GPUTexture; depthA: GPUTexture; depthB: GPUTexture;
  rcBuf: GPUBuffer; ccBuf: GPUBuffer; pipeId0: GPURenderPipeline; pipeId1: GPURenderPipeline;
  pipeVis: GPURenderPipeline; bgVis: GPUBindGroup;
  pipeSun: GPURenderPipeline; bgSun: GPUBindGroup; sunCamBuf: GPUBuffer; sunPos: Float32Array; sunFwd: Float32Array;
  sunDepth: GPUTexture; sunId: GPUTexture; sunT: GPUTexture;
  sunDepth2: GPUTexture; sunCamBuf2: GPUBuffer; bgSun2: GPUBindGroup; sun2Key: string;
  bgPeel: GPUBindGroup; bgId1: GPUBindGroup; pipeMarch: GPUComputePipeline; bgMarch: GPUBindGroup;
  pipeTaa: GPUComputePipeline | null; bgTaa: GPUBindGroup[]; taaBuf: GPUBuffer | null;
  pipeAcc: GPUComputePipeline; bgAcc: GPUBindGroup; blitPipe: GPURenderPipeline; blitBg: GPUBindGroup; blitUniform: GPUBuffer;
}

function setup(gpu: RtGpu, boxes: Float32Array, insts: Float32Array, imps: Float32Array,
               cam: ReturnType<typeof makeCam>, albedos: AtlasTex[], nds: AtlasTex[], ground: AtlasTex, cover: Uint8Array, pose: [number, number, number, number, number]): Pipes {
  const d = gpu.device;
  const mk = (a: Float32Array | Uint32Array, extra = 0): GPUBuffer => {
    const b = d.createBuffer({ size: a.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | extra });
    d.queue.writeBuffer(b, 0, a.buffer as ArrayBuffer, a.byteOffset, a.byteLength); return b;
  };
  const n = boxes.length / 8;
  // VisCam.pad0 is reused as projScale = H * viewProj[1][1] for adaptive march steps.
  const rc = new Float32Array(20); rc.set(cam.viewProj, 0); rc.set([pose[0], pose[1], pose[2], H * (cam.viewProj[5] ?? 0)], 16);
  const cc = new Float32Array(20); cc.set(cam.invViewProj, 0); cc.set([W, H, 10000, ((DBGMASK ? 4 : 0) | (!SHV1 ? 2 : 0) | (NOSHADOW ? 1 : 0) | (LOD0 ? 16 : 0) | (ALB0 ? 32 : 0) | (DBGSUN === 1 ? 64 : 0) | (DBGSUN === 2 ? 128 : 0) | (DBGSUN === 3 ? 256 : 0) | (SUNSIGN ? 512 : 0) | (DBGSUN === 4 ? 1024 : 0) | (DBGSUN === 5 ? 2048 : 0) | (DBGSUN === 6 ? 4096 : 0) | (DEBUG === 2 ? 8192 : 0) | (DEBUG === 3 ? 16384 : 0))], 16);
  if (SUNVIEW) {
    const sp = new Float32Array([pose[0],pose[1],pose[2]]), sf = new Float32Array([-Math.sin(pose[3]||0),0,-Math.cos(pose[3]||0)]);
    const S = makeSunVP(sp, sf);
    rc.set(S.vp.elements,0); rc.set([S.origin.x,S.origin.y,S.origin.z,SUN_RES*(S.vp.elements[5]??0)],16);
    cc.set(S.invVp.elements,0);
  }
  const rcBuf = mk(rc, GPUBufferUsage.UNIFORM), ccBuf = mk(cc, GPUBufferUsage.UNIFORM);
  const boxBuf = mk(boxes), instBuf = mk(insts), impBuf = mk(imps);
  const visible = new Uint32Array(n); for (let i = 0; i < n; i++) visible[i] = i;
  const visBuf = mk(visible);
  const cube = makeCubeGeom(d, mk);
  const tex = (f: GPUTextureFormat, u: GPUTextureUsageFlags): GPUTexture => d.createTexture({ size: [W, H], format: f, usage: u });
  const depthA = tex('depth24plus', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING);
  const depthB = tex('depth24plus', GPUTextureUsage.RENDER_ATTACHMENT);
  const id0 = tex('r32uint', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC);
  const id1 = tex('r32uint', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC);
  const tTex = tex('r32float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING);
  // CP1: sun-space shadow map (ortho, camera-following), rendered by the same visMarch shader.
  const sunTex = (f: GPUTextureFormat, u: GPUTextureUsageFlags): GPUTexture =>
    d.createTexture({ size: [SUN_RES, SUN_RES], format: f, usage: u });
  const sunDepth = sunTex('depth24plus', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING);
  const sunId = sunTex('r32uint', GPUTextureUsage.RENDER_ATTACHMENT);
  const sunT = sunTex('r32float', GPUTextureUsage.RENDER_ATTACHMENT);
  const sunPos = new Float32Array([pose[0], pose[1], pose[2]]);
  const sunFwd = new Float32Array([-Math.sin(pose[3] || 0), 0, -Math.cos(pose[3] || 0)]);
  const sunCamBuf = d.createBuffer({ size: 144, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const sunDepth2 = d.createTexture({ size: [SUN2_RES, SUN2_RES], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  const sunCamBuf2 = d.createBuffer({ size: 144, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const missBuf = d.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  d.queue.writeBuffer(missBuf, 0, new Uint32Array([0]));
  const outTex = tex('rgba16float', GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC);
  const flagsBuf = mk(new Uint32Array([1, STABLE ? 4 : 6, 0, 1]), GPUBufferUsage.UNIFORM);
  // Play: SmartImposter picks a random frame per (pixel, frame, tree) and lets TAA average it (taaDemo.wgsl).
  if (PLAY && !TAA) d.queue.writeBuffer(flagsBuf, 4, new Uint32Array([4]));

  const e = (b: number, r: GPUBindingResource): GPUBindGroupEntry => ({ binding: b, resource: r });
  const rp = makeRasterPeels(d, gpu.format, rcBuf, boxBuf, visBuf, depthA);
  const { pipeId0, pipeId1, bgPeel, bgId1 } = rp;

  // X3: one raster pass that marches each tree in the fragment shader and writes the exact
  // hit depth. cullMode:'front' draws back faces so a camera inside a box still sees leaves.
  const vm = d.createShaderModule({ code: commonSrc + '\n' + visSrc });
  const pipeVis = d.createRenderPipeline({
    layout: 'auto',
    vertex: { module: vm, entryPoint: 'vs', buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }] },
    fragment: { module: vm, entryPoint: 'fsVis', targets: [{ format: 'r32uint' }, { format: 'r32float' }] },
    primitive: { topology: 'triangle-list', cullMode: 'front' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' }
  });
  // alb0/1/2 (bindings 4-6) are declared but unused in fsVis, so 'auto' layout drops them.
  const bgVis = d.createBindGroup({ layout: pipeVis.getBindGroupLayout(0), entries: [
    e(0, { buffer: rcBuf }), e(1, { buffer: boxBuf }), e(2, { buffer: instBuf }), e(3, { buffer: impBuf }),
    e(7, nds[0]!.tex.createView()), e(8, nds[1]!.tex.createView()), e(9, nds[2]!.tex.createView()),
    e(10, albedos[0]!.samp) ]});

  const sm = d.createShaderModule({ code: commonSrc + '\n' + sunDepthSrc });
  const pipeSun = d.createRenderPipeline({
    layout: 'auto',
    vertex: { module: sm, entryPoint: 'vs', buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }] },
    fragment: { module: sm, entryPoint: 'fs', targets: [] },
    primitive: { topology: 'triangle-list', cullMode: 'front' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' }
  });
  const bgSun = d.createBindGroup({ layout: pipeSun.getBindGroupLayout(0), entries: [
    e(0, { buffer: sunCamBuf }), e(1, { buffer: boxBuf }), e(2, { buffer: instBuf }), e(3, { buffer: impBuf }),
    e(4, nds[0]!.tex.createView()), e(5, nds[1]!.tex.createView()), e(6, nds[2]!.tex.createView()),
    e(7, albedos[0]!.samp) ]});
  const bgSun2 = d.createBindGroup({ layout: pipeSun.getBindGroupLayout(0), entries: [
    e(0, { buffer: sunCamBuf2 }), e(1, { buffer: boxBuf }), e(2, { buffer: instBuf }), e(3, { buffer: impBuf }),
    e(4, nds[0]!.tex.createView()), e(5, nds[1]!.tex.createView()), e(6, nds[2]!.tex.createView()),
    e(7, albedos[0]!.samp) ]});
  const mm = d.createShaderModule({ code: commonSrc + '\n' + marchSrc });
  const pipeMarch = d.createComputePipeline({ layout: 'auto', compute: { module: mm, entryPoint: 'main' } });
  const coverTex = d.createTexture({ size: [1024, 1024], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  d.queue.writeTexture({ texture: coverTex }, cover.buffer as ArrayBuffer, { bytesPerRow: 1024 }, [1024, 1024]);
  const bgMarch = d.createBindGroup({ layout: pipeMarch.getBindGroupLayout(0), entries: [
    e(0, { buffer: ccBuf }), e(1, { buffer: boxBuf }), e(2, outTex.createView()),
    e(3, albedos[0]!.tex.createView()), e(4, albedos[1]!.tex.createView()), e(5, albedos[2]!.tex.createView()),
    e(6, nds[0]!.tex.createView()), e(7, nds[1]!.tex.createView()), e(8, nds[2]!.tex.createView()),
    e(9, albedos[0]!.samp), e(10, { buffer: flagsBuf }),
    e(12, id0.createView()), e(13, id1.createView()), e(14, { buffer: instBuf }), e(15, { buffer: impBuf }),
    e(16, ground.tex.createView()), e(17, coverTex.createView()), e(18, tTex.createView()), e(19, { buffer: missBuf }),
    e(20, sunDepth.createView()), e(21, { buffer: sunCamBuf }),
    e(22, sunDepth2.createView()), e(23, { buffer: sunCamBuf2 }),
     ]});

  const acc = makeAccumulator(d, W, H, outTex);
  const { pipe: pipeAcc, bg: bgAcc, accBuf } = acc;
  let pipeTaa: GPUComputePipeline | null = null, taaBuf: GPUBuffer | null = null; const bgTaa: GPUBindGroup[] = [];
  if (TAA) {
    const hist = [0, 1].map(() => tex('rgba16float', GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING));
    taaBuf = d.createBuffer({ size: 176, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    pipeTaa = d.createComputePipeline({ layout: 'auto', compute: { module: d.createShaderModule({ code: taaSrc }), entryPoint: 'main' } });
    for (let k = 0; k < 2; k++) bgTaa.push(d.createBindGroup({ layout: pipeTaa.getBindGroupLayout(0), entries: [
      e(0, outTex.createView()), e(1, hist[k]!.createView()), e(2, hist[1 - k]!.createView()), e(3, { buffer: taaBuf }), e(4, { buffer: accBuf }) ]}));
  }
  // blit from accumulation buffer using the shared blitAcc shader
  const blitSrc = `struct P { n:u32, w:u32, h:u32, p:u32 };
@group(0) @binding(0) var<storage,read> acc: array<vec4f>;
@group(0) @binding(1) var<uniform> p:P;
struct V { @builtin(position) pos:vec4f, @location(0) uv:vec2f };
@vertex fn vs(@builtin(vertex_index) i:u32)->V { let q=array<vec2f,3>(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));
 var o:V; o.pos=vec4f(q[i],0.,1.); o.uv=vec2f((q[i].x+1.)*.5,(1.-q[i].y)*.5); return o; }
@fragment fn fs(v:V)->@location(0) vec4f { let xy=clamp(vec2i(v.uv*vec2f(f32(p.w),f32(p.h))),vec2i(0),vec2i(i32(p.w)-1,i32(p.h)-1));
 return vec4f(acc[xy.y*i32(p.w)+xy.x].rgb/f32(p.n),1.); }`;
  const bmod = d.createShaderModule({ code: blitSrc });
  const blitPipe = d.createRenderPipeline({ layout: 'auto', vertex: { module: bmod, entryPoint: 'vs' },
    fragment: { module: bmod, entryPoint: 'fs', targets: [{ format: gpu.format }] }, primitive: { topology: 'triangle-list' } });
  const bu = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  d.queue.writeBuffer(bu, 0, new Uint32Array([ACCUM, W, H, 0]));
  const blitBg = d.createBindGroup({ layout: blitPipe.getBindGroupLayout(0), entries: [
    e(0, { buffer: accBuf }), e(1, { buffer: bu }) ]});
  return { n, vbuf: cube.vbuf, ibuf: cube.ibuf, accBuf, flagsBuf, missBuf, id0Tex: id0, id1Tex: id1, tTex, depthA, depthB, rcBuf, ccBuf, pipeId0, pipeId1, pipeVis, bgVis, pipeSun, bgSun, sunCamBuf, sunPos, sunFwd, sunDepth, sunId, sunT, sunDepth2, sunCamBuf2, bgSun2, sun2Key: '', bgPeel, bgId1, pipeMarch, bgMarch, pipeTaa, bgTaa, taaBuf, pipeAcc, bgAcc, blitPipe, blitBg, blitUniform: bu };
}

function frame(gpu: RtGpu, p: Pipes, idx: number, timer: GpuTimer | null, timed: boolean): void {
  const d = gpu.device, enc = d.createCommandEncoder();
  // CP1: sun-space shadow map, camera-following ortho, jittered sun dir per frame.
  if (SHV1) {
    const S = makeSunVP(p.sunPos, p.sunFwd);
    const vp = S.vp;
    const sc = new Float32Array(36); sc.set(vp.elements, 0);
    sc.set(S.invVp.elements, 16);
    sc.set([S.dir.x, S.dir.y, S.dir.z, SUN_RES * (vp.elements[5] ?? 0)], 32); // SHV1e: sun forward
    d.queue.writeBuffer(p.sunCamBuf, 0, sc);
    const sp: GPURenderPassDescriptor = {
      colorAttachments: [],
      depthStencilAttachment: { view: p.sunDepth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' }
    };
    if (timer && timed) sp.timestampWrites = timer.slot('shadow') as GPURenderPassTimestampWrites;
    const spass = enc.beginRenderPass(sp);
    spass.setPipeline(p.pipeSun); spass.setBindGroup(0, p.bgSun);
    spass.setVertexBuffer(0, p.vbuf); spass.setIndexBuffer(p.ibuf, 'uint16');
    spass.drawIndexed(36, p.n, 0, 0, 0); spass.end();
    // Far cascade: target snapped to a 50 m grid so flying re-renders it every ~50 m, not every frame.
    const c50 = new Float32Array([Math.round(p.sunPos[0]! / 50) * 50, p.sunPos[1]!, Math.round(p.sunPos[2]! / 50) * 50]);
    const S2 = makeSunVP(c50, p.sunFwd, SUN2_HALF, SUN2_RES, SUN2_BACK, SUN2_FAR);
    const key = S2.origin.toArray().map((v) => v.toFixed(2)).join(',');
    if (key !== p.sun2Key) { // static trees + texel-snapped target: re-render only on a texel move
      p.sun2Key = key;
      const s2 = new Float32Array(36); s2.set(S2.vp.elements, 0); s2.set(S2.invVp.elements, 16);
      s2.set([S2.dir.x, S2.dir.y, S2.dir.z, SUN2_RES * (S2.vp.elements[5] ?? 0)], 32);
      d.queue.writeBuffer(p.sunCamBuf2, 0, s2);
      const f2 = enc.beginRenderPass({ colorAttachments: [],
        depthStencilAttachment: { view: p.sunDepth2.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
      f2.setPipeline(p.pipeSun); f2.setBindGroup(0, p.bgSun2);
      f2.setVertexBuffer(0, p.vbuf); f2.setIndexBuffer(p.ibuf, 'uint16');
      f2.drawIndexed(36, p.n, 0, 0, 0); f2.end();
    }
  }
  // X3: ONE visibility pass replaces id0 + id1 peel. Each fragment marches its tree and writes
  // the real hit depth, so overlapping trees resolve correctly without an ellipsoid or K-limit.
  const vd: GPURenderPassDescriptor = {
    colorAttachments: [
      { view: p.id0Tex.createView(), clearValue: { r: 0xffffffff, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' },
      { view: p.tTex.createView(), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' } ],
    depthStencilAttachment: { view: p.depthA.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' }
  };
  if (timer && timed) vd.timestampWrites = timer.slot('vis') as GPURenderPassTimestampWrites;
  const a = enc.beginRenderPass(vd);
  a.setPipeline(p.pipeVis); a.setBindGroup(0, p.bgVis); a.setVertexBuffer(0, p.vbuf); a.setIndexBuffer(p.ibuf, 'uint16');
  a.drawIndexed(36, p.n, 0, 0, 0); a.end();
  d.queue.writeBuffer(p.flagsBuf, 8, new Uint32Array([idx]));
  const cd: GPUComputePassDescriptor = {};
  if (timer && timed) cd.timestampWrites = timer.slot('march');
  const cp = enc.beginComputePass(cd);
  cp.setPipeline(p.pipeMarch); cp.setBindGroup(0, p.bgMarch); cp.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8));
  if (p.pipeTaa) { cp.setPipeline(p.pipeTaa); cp.setBindGroup(0, p.bgTaa[idx & 1]!); }
  else { cp.setPipeline(p.pipeAcc); cp.setBindGroup(0, p.bgAcc); }
  cp.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8)); cp.end();
  if (timer && timed) timer.resolve(enc);
  d.queue.submit([enc.finish()]);
}


/** rAF loop: move camera, re-upload uniforms, raster+march, present on canvas. */
function playLoop(gpu: RtGpu, p: Pipes, step: (dt: number) => Pose): void {
  // runner hook: read the presented (TAA) frame mid-flight; WebGPU canvas screenshots are black headless
  (window as unknown as Record<string, unknown>).__grab = async (): Promise<string> => readAccPlate(gpu, p.accBuf, W, H, 1);
  let last = performance.now(), tick = 0;
  let fps = 0, fpsN = 0, fpsT = performance.now();
  let prevVP: Float32Array | null = null, prevPose: number[] = [0, 0, 0, 0, 0], still = 0;
  const loop = (): void => {
    const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
    const pose = step(dt);
    const c = makeCam(pose, W, H);
    const rc = new Float32Array(20); rc.set(c.viewProj, 0); rc.set([pose[0], pose[1], pose[2], H * (c.viewProj[5] ?? 0)], 16);
    const cc = new Float32Array(20); cc.set(c.invViewProj, 0); cc.set([W, H, 10000, ((DBGMASK ? 4 : 0) | (!SHV1 ? 2 : 0) | (NOSHADOW ? 1 : 0) | (LOD0 ? 16 : 0) | (ALB0 ? 32 : 0) | (DBGSUN === 1 ? 64 : 0) | (DBGSUN === 2 ? 128 : 0) | (DBGSUN === 3 ? 256 : 0) | (SUNSIGN ? 512 : 0) | (DBGSUN === 4 ? 1024 : 0) | (DBGSUN === 5 ? 2048 : 0) | (DBGSUN === 6 ? 4096 : 0))], 16);
    gpu.device.queue.writeBuffer(p.rcBuf, 0, rc.buffer);
    gpu.device.queue.writeBuffer(p.ccBuf, 0, cc.buffer);
    if (p.taaBuf) {
      const moved = !prevVP || pose.some((v, k) => v !== prevPose[k]);
      still = moved ? 0 : still + 1;
      const tu = new Float32Array(44); tu.set(c.invViewProj, 0); tu.set(prevVP ?? c.viewProj, 16);
      tu.set([pose[0], pose[1], pose[2], 0], 32); tu.set([prevPose[0]!, prevPose[1]!, prevPose[2]!, 0], 36);
      new Uint32Array(tu.buffer).set([W, H, prevVP ? 0 : 1, still], 40);
      gpu.device.queue.writeBuffer(p.taaBuf, 0, tu.buffer);
      prevVP = Float32Array.from(c.viewProj); prevPose = [...pose];
    } else gpu.device.queue.writeBuffer(p.accBuf, 0, new Float32Array(W * H * 4));
    gpu.device.queue.writeBuffer(p.blitUniform, 0, new Uint32Array([1, W, H, 0]));
    p.sunPos[0] = pose[0]; p.sunPos[1] = pose[1]; p.sunPos[2] = pose[2];
    p.sunFwd[0] = -Math.sin(pose[3]); p.sunFwd[2] = -Math.cos(pose[3]);
    frame(gpu, p, tick, null, false);
    present(gpu, p.blitPipe, p.blitBg);
    const el = document.getElementById('hud');
    fpsN++; if (now - fpsT >= 500) { fps = fpsN * 1000 / (now - fpsT); fpsN = 0; fpsT = now; }
    if (el) el.textContent = `${fps.toFixed(0)} FPS (${(1000 / Math.max(fps, 1e-3)).toFixed(1)} ms) | ${p.n.toLocaleString()} trees | ${W}x${H} | WASD move Q/E height arrows look Shift boost`;
    result.frames = tick;
    tick++;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

async function main(): Promise<void> {
  if (!navigator.gpu) throw new Error('WebGPU not available in this browser');
  if (PLAY) { W = window.innerWidth; H = window.innerHeight; }
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  canvas.width = W; canvas.height = H;
  const gpu = await initGpu(canvas);
  const urls = [0, 1, 2].map((i) => [`${import.meta.env.BASE_URL}pack${i}.albedo.png`, `${import.meta.env.BASE_URL}pack${i}.normal.png`]);
  const albedos = await Promise.all(urls.map(([a]) => loadAtlasTex(gpu, a!)));
  const nds = await Promise.all(urls.map(([, b]) => loadAtlasTex(gpu, b!)));
  const ground = await loadAtlasTex(gpu, groundUrl);
  const packsIn = await Promise.all([0, 1, 2].map(async (i) =>
    await (await fetch(`${import.meta.env.BASE_URL}pack${i}.json`)).json() as PackInfo));
  // 11-20: the march decodes full-range depth (z = d*2.1-1.05). A legacy front-half atlas would
  // silently drop everything behind the frame-centre plane (trunks) — refuse it instead.
  packsIn.forEach((pk, i) => { if (pk.depth !== 'full') throw new Error(`pack${i}.json: depth atlas is not 'full' (re-bake with bakel0)`); });
  const scene = SCENE === 'gallery' ? makeGalleryScene(packsIn) : makeScene(packsIn);
  const cam = makeCam(POSE, W, H);
  const cover = makeCoverMap(scene.boxes);
  const p = setup(gpu, scene.boxes, scene.insts, scene.imps, cam, albedos, nds, ground, cover, POSE);
  if (PLAY) {
    result.done = true; result.mode = 'play'; result.trees = p.n;
    playLoop(gpu, p, flightControls([0, POSE[1], POSE[2], POSE[3], POSE[4]]));
    return;
  }
  const timer = gpu.hasTs ? new GpuTimer(gpu.device) : null;
  let lastPlate = '';

  /** SI0 harness: render one STILL (set camera uniforms, clear the accumulators, N frames,
   *  read the plate back). The default path calls this once with (POSE, ACCUM), so the
   *  shipped image is unchanged; the runner calls it again per view/pose. */
  const renderStill = async (pose: readonly [number, number, number, number, number], frames: number): Promise<Record<string, unknown>> => {
    const c = makeCam(pose, W, H);
    const rc = new Float32Array(20); rc.set(c.viewProj, 0); rc.set([pose[0], pose[1], pose[2], H * (c.viewProj[5] ?? 0)], 16);
    const cc = new Float32Array(20); cc.set(c.invViewProj, 0); cc.set([W, H, 10000, ((DBGMASK ? 4 : 0) | (!SHV1 ? 2 : 0) | (NOSHADOW ? 1 : 0) | (LOD0 ? 16 : 0) | (ALB0 ? 32 : 0) | (DBGSUN === 1 ? 64 : 0) | (DBGSUN === 2 ? 128 : 0) | (DBGSUN === 3 ? 256 : 0) | (SUNSIGN ? 512 : 0) | (DBGSUN === 4 ? 1024 : 0) | (DBGSUN === 5 ? 2048 : 0) | (DBGSUN === 6 ? 4096 : 0) | (DEBUG === 2 ? 8192 : 0) | (DEBUG === 3 ? 16384 : 0))], 16);
    gpu.device.queue.writeBuffer(p.rcBuf, 0, rc);
    gpu.device.queue.writeBuffer(p.ccBuf, 0, cc);
    // a fresh accumulator + miss counter for every still (the single default still starts zeroed)
    gpu.device.queue.writeBuffer(p.accBuf, 0, new Float32Array(W * H * 4));
    gpu.device.queue.writeBuffer(p.missBuf, 0, new Uint32Array([0]));
    p.sunPos[0] = pose[0]; p.sunPos[1] = pose[1]; p.sunPos[2] = pose[2];
    p.sunFwd[0] = -Math.sin(pose[3]); p.sunFwd[2] = -Math.cos(pose[3]);
    const totals: number[] = [], visTotals: number[] = [], shadowTotals: number[] = [];
    for (let f = 0; f < frames; f++) {
      const timed = timer !== null && f >= frames - 8;
      frame(gpu, p, f, timer, timed);
      if (timer && timed) {
        const ms = await timer.collect();
        const total = (ms.vis || 0) + (ms.march || 0) + (ms.shadow || 0);
        if (total > 0) { totals.push(total); visTotals.push(ms.vis || 0); shadowTotals.push(ms.shadow || 0); }
      }
    }
    const plate = await readAccPlate(gpu, p.accBuf, W, H, frames);
    lastPlate = plate;
    const missRead = gpu.device.createBuffer({ size: 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const me = gpu.device.createCommandEncoder();
    me.copyBufferToBuffer(p.missBuf, 0, missRead, 0, 4);
    gpu.device.queue.submit([me.finish()]);
    await missRead.mapAsync(GPUMapMode.READ);
    const missN = new Uint32Array(missRead.getMappedRange().slice(0))[0]!;
    missRead.unmap();
    const [cx, cy] = project(c, [0, 6, 40], W, H);
    const passes = totals.length ? (totals.sort((a, b) => a - b)[Math.floor(totals.length / 2)] ?? 0) : 0;
    return { W, H, plate, trees: p.n, cx, cy, passes, missPct: 100 * missN / (frames * W * H),
      shadowMs: shadowTotals.length ? (shadowTotals.sort((a, b) => a - b)[Math.floor(shadowTotals.length / 2)] ?? 0) : 0,
      visMs: visTotals.length ? (visTotals.sort((a, b) => a - b)[Math.floor(visTotals.length / 2)] ?? 0) : 0,
      samples: totals.length };
  };
  // Runner API: render a pose and grab its plate SEPARATELY so a long sweep holds one plate
  // at a time instead of hundreds of base64 strings in one RPC reply. `ready` flips only
  // AFTER the page's own default still has finished: the GpuTimer has one MAP_READ buffer,
  // so an overlapping render would hit "buffer already has an outstanding map pending".
  const siApi: Record<string, unknown> = {
    ready: false, scene: SCENE, W, H, trees: p.n,
    render: async (pose: number[], frames: number): Promise<Record<string, unknown>> => {
      const r = await renderStill(pose as [number, number, number, number, number], frames || ACCUM);
      const { plate: _plate, ...stats } = r; void _plate; return stats;
    },
    grab: async (): Promise<string> => lastPlate,
    setDebug: (m: number): void => {
      DEBUG = m;
      (result.harness as Record<string, unknown>).debug = m;
    }
  };
  (window as unknown as Record<string, unknown>).__si = siApi;
  (window as unknown as Record<string, unknown>).__grab = async (): Promise<string> => lastPlate;

  if (VIEWS) {
    const plates: Record<string, unknown>[] = [];
    for (const seg of VIEWS.split(';')) {
      const f = seg.split(',').map(Number);
      if (f.length < 5 || !f.slice(0, 5).every(Number.isFinite)) continue;
      const pose = [f[0]!, f[1]!, f[2]!, f[3]!, f[4]!] as [number, number, number, number, number];
      const name = seg.split(',')[7] || `${f[0]},${f[1]},${f[2]},${f[3]},${f[4]}`;
      const r = await renderStill(pose, ACCUM);
      plates.push({ name, pose, ...r });
    }
    present(gpu, p.blitPipe, p.blitBg);
    Object.assign(result, { done: true, mode: 'views', views: plates, W, H, trees: p.n });
    siApi.ready = true;
    return;
  }
  const single = await renderStill(POSE, ACCUM);
  siApi.ready = true;
  present(gpu, p.blitPipe, p.blitBg); // plate readback above is only for the runner
  const { plate, ...stats } = single;
  const hud = `${p.n.toLocaleString()} trees  ${W}x${H}\nGPU vis+march+shadow: ${(stats.passes as number).toFixed(2)} ms\nbudget 8.00 ms  ${(stats.passes as number) <= 8 ? 'PASS' : 'FAIL'}\noffline capture, ms = real GPU time`;
  const el = document.getElementById('hud'); if (el) el.textContent = hud;
  Object.assign(result, { done: true, W, H, plate, trees: p.n, ...stats, hud });
}
main().catch(fail);
