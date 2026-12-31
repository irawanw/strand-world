/* r2Main.ts - R2 impostor march debug ladder (playbook §5.4/§5.5): single hero oak,
 * per-pixel ray-box + marchFrame. Rungs b0/b1/b2 (debug numbers), b (fixed nearest frame),
 * c (stochastic pickFrame) and d (?accum=N, stochastic + f32 accumulation). Writes window.__RT.
 */
import * as THREE from 'three';
import { GpuTimer, type RtGpu } from './gpu';
import { frameDir, frameBasis } from '../render/veg/pack/hemiOct';
import { project } from './camMath';
import { readAccPlate, initR2Page } from './readPlate';
// Hero tree pack atlases (species-neutral asset name; copied into public/ by the harness).
import commonSrc from './shaders/common.wgsl?raw';
import marchSrc from './shaders/impostorMarch.wgsl?raw';
import accSrc from './shaders/acc.wgsl?raw';

const root = document.getElementById('info')!;
const say = (s: string): void => { root.textContent = s; };
const q = new URLSearchParams(location.search);
const W = Number(q.get('w') || 960), H = Number(q.get('h') || 540);
const DIST = Number(q.get('dist') || 60);          // camera distance from the hero tree
const ANG = Number(q.get('ang') || 0);             // orbit angle around the tree (radians)
const PITCH = Number(q.get('pitch') || 0);
const CAMY = Number(q.get('camY') || 6);
const DBG = q.get('dbg') || 'frame0';
const RUNG = q.get('rung') || 'b';                  // b0 | b1 | b2 | b | c | d
const RUNG_N: Record<string, number> = { b0: 1, b1: 2, b2: 3, b: 4, c: 5, d: 6 };
const ACCUM = Number(q.get('accum') || 1);
const FRAMES = Number(q.get('frames') || 30);
// X5: ?pack=0 uses the oak-0 atlas (R=4.0, bake centre (0,R*0.9,0)); ?mask=1 outputs a silhouette.
const PACK = q.get('pack');
const MASK = q.get('mask') === '1';
const ORTHO = q.get('ortho');          // D4: march along atlas frame k with the bake's ortho camera
const SUN = q.get('sun') === '1';       // R3: ortho shadow-map camera along the sun
const SHADOW = q.get('shadow') === '1'; // R3b: deterministic thr + jittered sun dirs
const TOG = Number(q.get('tog') || 0) | (SHADOW ? 128 : 0); // D4 toggle + R3b shadow bit
const DBGCOL = Number(q.get('dbgcol') || 0); // X5l: 1 albedo, 2 coverage, 3 normal, 4 depth

// Hero tree pack: R and bbox from the pack meta (height ~12.3 m -> R ~7.4 m).
const OAK_R = PACK === '0' ? 4.0 : 7.4, OAK_C: [number, number, number] = [0, OAK_R * 0.9, 0];
const IMP = new Float32Array([...OAK_C, OAK_R, 8, 320, 0, 0]);
const BOX = new Float32Array([
  OAK_C[0] - OAK_R, 0, OAK_C[2] - OAK_R, 0,
  OAK_C[0] + OAK_R, OAK_R * 1.9, OAK_C[2] + OAK_R, 0
]);

const result: Record<string, unknown> = { done: false };
(window as unknown as Record<string, unknown>).__RT = result;
function fail(e: unknown): void {
  Object.assign(result, { done: true, error: String((e as Error)?.stack || e).slice(0, 600) });
  say('ERROR ' + e); console.error('[r2]', e);
}

/** Build the accumulation pipeline + buffer (one f32 RGBA per pixel). */
function makeAccumulator(gpu: RtGpu, outTex: GPUTexture): { pipe: GPUComputePipeline; bg: GPUBindGroup; acc: GPUBuffer; pBuf: GPUBuffer } {
  const mod = gpu.device.createShaderModule({ code: accSrc });
  const pipe = gpu.device.createComputePipeline({ layout: 'auto', compute: { module: mod, entryPoint: 'main' } });
  const pBuf = gpu.device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  gpu.device.queue.writeBuffer(pBuf, 0, new Uint32Array([W, H, 0, 0]));
  const acc = gpu.device.createBuffer({ size: W * H * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  gpu.device.queue.writeBuffer(acc, 0, new Float32Array(W * H * 4));
  const bg = gpu.device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: pBuf } },
    { binding: 1, resource: outTex.createView() },
    { binding: 2, resource: { buffer: acc } }
  ]});
  return { pipe, bg, acc, pBuf };
}

async function main(): Promise<void> {
  say('loading atlas…');
  const pose: [number, number, number, number, number] = [DIST * Math.sin(ANG), CAMY, DIST * Math.cos(ANG), ANG, PITCH];
  const atlasUrls = PACK === '0'
    ? { albedo: `${import.meta.env.BASE_URL}pack0.albedo.png`, normal: `${import.meta.env.BASE_URL}pack0.normal.png` }
    : undefined;
  const { gpu, albedo, depth, cam } = await initR2Page(W, H, pose, atlasUrls);
  if (ORTHO !== null) {
    const k = Number(ORTHO), gx = k % 8, gy = Math.floor(k / 8);
    const f = SUN ? new THREE.Vector3(0.4, 0.8, -0.45).normalize() : frameDir(gx, gy, 8);
    const up = frameBasis(f).u;
    (result as Record<string, unknown>).sunDir = f.toArray();
    const RR = 4.0, ctr = new THREE.Vector3(0, RR * 0.9, 0), dist = RR * 1.05;
    const oc = new THREE.OrthographicCamera(-RR * 1.05, RR * 1.05, RR * 1.05, -RR * 1.05, 0.01, dist + RR * 1.5);
    oc.position.copy(ctr).addScaledVector(f, dist); oc.up.copy(up); oc.lookAt(ctr); oc.updateMatrixWorld();
    const E = RR * 1.05, far = dist + RR * 1.5;
    // Canonical WebGPU [0,1]-depth ortho, same helper makeCam uses for perspective.
    const P = new THREE.Matrix4().makeOrthographic(-E, E, E, -E, 0.01, far, THREE.WebGPUCoordinateSystem);
    const m = P.clone().multiply(oc.matrixWorldInverse);
    cam.viewProj = new Float32Array(m.elements);
    cam.invViewProj = new Float32Array(m.clone().invert().elements);
    (result as Record<string, unknown>).camGeo = {
      dir: f.toArray(), right: new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0), f).normalize().toArray(),
      up: up.toArray(), centre: ctr.toArray(), half: E
    };
  }

  const mk = (data: Float32Array | Uint32Array, extra = 0): GPUBuffer => {
    const b = gpu.device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | extra });
    gpu.device.queue.writeBuffer(b, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
    gpu.mem.gpuBytes += data.byteLength; return b;
  };
  const mc = new Float32Array(20);
  mc.set(cam.invViewProj, 0); mc.set([W, H, 10000, 0], 16);
  const mcBuf = mk(mc, GPUBufferUsage.UNIFORM);
  const flags = mk(new Uint32Array([MASK ? 3 : 0, RUNG_N[RUNG] ?? 4, 0, DBGCOL]), GPUBufferUsage.UNIFORM);
  const togBuf = mk(new Uint32Array([TOG, 0, 0, 0]), GPUBufferUsage.UNIFORM);
  const outTex = gpu.device.createTexture({ size: [W, H], format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING });
  const dbgBuf = gpu.device.createBuffer({ size: 12 * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });

  const mod = gpu.device.createShaderModule({ code: commonSrc + '\n' + marchSrc });
  const pipe = gpu.device.createComputePipeline({ layout: 'auto', compute: { module: mod, entryPoint: 'main' } });
  const bg = gpu.device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: mcBuf } }, { binding: 1, resource: { buffer: mk(BOX) } },
    { binding: 2, resource: outTex.createView() }, { binding: 3, resource: albedo.tex.createView() },
    { binding: 4, resource: depth.tex.createView() }, { binding: 5, resource: albedo.samp },
    { binding: 6, resource: { buffer: mk(IMP, GPUBufferUsage.UNIFORM) } }, { binding: 7, resource: { buffer: flags } },
    { binding: 8, resource: { buffer: dbgBuf } },
    // Unused in isolated mode (flags.x=0) but required by the auto layout.
    { binding: 9, resource: gpu.device.createTexture({ size: [1, 1], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING }).createView() },
    { binding: 10, resource: gpu.device.createTexture({ size: [1, 1], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING }).createView() },
    { binding: 11, resource: { buffer: togBuf } }
  ]});
  const acc = makeAccumulator(gpu, outTex);
  const timer = gpu.hasTs ? new GpuTimer(gpu.device) : null;
  const times: number[] = [];
  for (let f = 0; f < ACCUM; f++) {
    gpu.device.queue.writeBuffer(flags, 8, new Uint32Array([f])); // flags.z = frame index (stochastic seed)
    if (SHADOW) {
      const sd = new THREE.Vector3(0.4, 0.8, -0.45).normalize();
      const a = f * 0.0174533 * 2.399, r = 0.03 * Math.sqrt((f % 37 + 1) / 37);
      sd.x += Math.cos(a) * r; sd.y += Math.sin(a) * r * 0.5; sd.normalize();
      const rf = sd, ru = frameBasis(rf).u;
      const oc = new THREE.OrthographicCamera(-4.2, 4.2, 4.2, -4.2, 0.01, 4.2 + 6);
      const ctr = new THREE.Vector3(0, 3.6, 0);
      oc.position.copy(ctr).addScaledVector(rf, 4.2); oc.up.copy(ru); oc.lookAt(ctr); oc.updateMatrixWorld();
      const PP = new THREE.Matrix4().makeOrthographic(-4.2, 4.2, 4.2, -4.2, 0.01, 4.2 + 6, THREE.WebGPUCoordinateSystem);
      const ivp = PP.clone().multiply(oc.matrixWorldInverse).invert();
      gpu.device.queue.writeBuffer(mcBuf, 0, new Float32Array(ivp.elements));
    }
    const enc = gpu.device.createCommandEncoder();
    const cd: GPUComputePassDescriptor = {};
    if (timer && f >= ACCUM - FRAMES) cd.timestampWrites = timer.slot('march');
    const p = enc.beginComputePass(cd);
    p.setPipeline(pipe); p.setBindGroup(0, bg);
    p.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8));
    p.setPipeline(acc.pipe); p.setBindGroup(0, acc.bg);
    p.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8)); p.end();
    if (timer && f >= ACCUM - FRAMES) timer.resolve(enc);
    gpu.device.queue.submit([enc.finish()]);
    if (timer && f >= ACCUM - FRAMES) { const ms = await timer.collect(); if (ms?.march !== undefined) times.push(ms.march); }
  }
  const plate = await readAccPlate(gpu, acc.acc, W, H, ACCUM);
  const drb = gpu.device.createBuffer({ size: 12 * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const de = gpu.device.createCommandEncoder();
  de.copyBufferToBuffer(dbgBuf, 0, drb, 0, 12 * 16);
  gpu.device.queue.submit([de.finish()]);
  await drb.mapAsync(GPUMapMode.READ);
  const dbgNums = Array.from(new Float32Array(drb.getMappedRange().slice(0))); drb.unmap();
  console.log('[r2] dbgNums', JSON.stringify(dbgNums));
  const [px, py] = project(cam, OAK_C, W, H);
  Object.assign(result, { done: true, orthoK: ORTHO, tog: TOG, ivp: Array.from(cam.invViewProj),
    provenance: { role: 'impostor', variant: PACK === '0' ? 0 : 'hero', seed: PACK === '0' ? 7 : 1,
      atlasUrl: PACK === '0' ? `${import.meta.env.BASE_URL}pack0.albedo.png` : `${import.meta.env.BASE_URL}hero3.albedo.png`,
      normalUrl: PACK === '0' ? `${import.meta.env.BASE_URL}pack0.normal.png` : `${import.meta.env.BASE_URL}hero3.normal.png` },
    dbg: DBG, rung: RUNG, dist: DIST, W, H, plate, cx: px, cy: py,
    dbgNums, marchMs: times.length ? times.sort((a,b)=>a-b)[Math.floor(times.length/2)] : 0, mem: gpu.mem.gpuBytes });
  say(`march ${result.marchMs} ms  centre (${Math.round(px)},${Math.round(py)})`);
}

main().catch(fail);
