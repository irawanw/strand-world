/* r1cMain.ts - R1c raster-traversal experiment (playbook 4.9).
 * Pass A depth-only instanced boxes -> Pass B K=2 id peels (r32uint) -> Pass C compute
 * solid-box hit on the front ids. Per-pass GPU ms from timestamp queries.
 * Correctness: with ?dbg=id0 the colour (id hash) must match the R1 solid trace image.
 * Writes window.__RT = {done, passes:{id0,id1,C,total}, idBothMissPct, ...}.
 */
import { initGpu, GpuTimer, type RtGpu } from './gpu';
import { makePlants, makePolicyScene, makeWorldScene } from './scene';
import { makeCam } from './camMath';
import commonSrc from './shaders/common.wgsl?raw';
import rasterCommonSrc from './shaders/rasterCommon.wgsl?raw';
import peelSrc from './shaders/peel.wgsl?raw';
import computeHitSrc from './shaders/computeHit.wgsl?raw';
import cullSrc from './shaders/cull.wgsl?raw';

const root = document.getElementById('info')!;
const say = (s: string): void => { root.textContent = s; };
const q = new URLSearchParams(location.search);
const SCENE = q.get('scene') || 'policy';
const CAM = q.get('cam') || 'poc_ground';
const S = Number(q.get('s') || 0.67);
const FRAMES = Number(q.get('frames') || 60), WARM = Number(q.get('warm') || 20);
const DBG = q.get('dbg') || '';
const N = Number(q.get('n') || 30000);

// Real worldPoc POC_CAMS poses [x, y, z, yaw, pitch] (x/z from worldPoc, eyeM for y).
// Using rtlab-local poses was a mistake — aerial is a required gate cam.
const CAMS: Record<string, [number, number, number, number, number]> = {
  poc_ground: [-1800, 1.7, -3990, -0.6, -0.05],
  poc_meadow: [-1835, 1.7, -3980, 0.2, 0.05],
  poc_aerial: [-1820, 100, -4000, 0, -1.25],
  poc_oak: [-1850, 2, -4000, -0.5, 0]
};

const result: Record<string, unknown> = { done: false };
(window as unknown as Record<string, unknown>).__RT = result;
function fail(e: unknown): void {
  Object.assign(result, { done: true, error: String((e as Error)?.stack || e).slice(0, 600) });
  say('ERROR ' + e); console.error('[r1c]', e);
}

/** ONE camera source of truth: RCam (viewProj+origin, 80 B) for raster and CCam
 *  (invViewProj+params, 96 B) for pass C. Both come from the same makeCam, so they match. */
function buildCams(w: number, h: number, plantCount: number): { rc: Float32Array; cc: Float32Array; ct: Float32Array } {
  const m = makeCam(CAMS[CAM] ?? CAMS.poc_ground!, w, h);
  const rc = new Float32Array(20);           // RCam: viewProj mat4 + origin vec3 + pad
  rc.set(m.viewProj, 0); rc.set(m.origin, 16);
  const cc = new Float32Array(24);           // CCam: invViewProj mat4 + 4 params + sunDir + pad
  cc.set(m.invViewProj, 0);
  cc.set([w, h, 10000, DBG === 'id0' ? 1 : 0], 16); // width, height, tMax, dbg
  cc.set([0.4, 0.8, -0.45, 0], 20);                // sunDir, pad
  // CullCam: viewProj mat4 + origin vec3 + pad + imageH/tanHalf/count.
  const ct = new Float32Array(28);
  ct.set(m.viewProj, 0); ct.set(m.origin, 16);
  ct.set([h, Math.tan((70 * Math.PI / 180) / 2), 0, 0], 20);
  new Uint32Array(ct.buffer)[22] = plantCount; // WGSL reads CullCam.count as u32
  return { rc, cc, ct };
}

export interface R1cPipes {
  boxBuf: GPUBuffer; rcBuf: GPUBuffer; camBuf: GPUBuffer; cullBuf: GPUBuffer;
  visibleBuf: GPUBuffer; argsBuf: GPUBuffer; chkBuf: GPUBuffer; n: number;
  vbuf: GPUBuffer; ibuf: GPUBuffer;
  depthA: GPUTexture; depthB: GPUTexture; id0: GPUTexture; id1: GPUTexture; outTex: GPUTexture;
  pipeId0: GPURenderPipeline; pipeId1: GPURenderPipeline;
  pipeDebug: GPURenderPipeline; pipeCompute: GPUComputePipeline; pipeCull: GPUComputePipeline;
  bgPeel: GPUBindGroup; bgId1: GPUBindGroup; bgCompute: GPUBindGroup; bgCull: GPUBindGroup;
  timer: GpuTimer | null; ctx: GPUCanvasContext; format: GPUTextureFormat; w: number; h: number;
}

interface R1cModules { pipeId0: GPURenderPipeline; pipeId1: GPURenderPipeline; pipeDebug: GPURenderPipeline; pipeCompute: GPUComputePipeline; pipeCull: GPUComputePipeline }

/** Build the 4 raster pipelines (A, id0, id1, debug) + the compute pipeline. */
function makePipelines(device: GPUDevice, format: GPUTextureFormat): R1cModules {
  const src = commonSrc + '\n' + rasterCommonSrc + '\n' + peelSrc;
  const v: GPUVertexBufferLayout = { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] };
  const raster = (entry: string, targets: GPUColorTargetState[], depthWrite: boolean, cmp: GPUCompareFunction): GPURenderPipeline => {
    const mod = device.createShaderModule({ code: src });
    return device.createRenderPipeline({ layout: 'auto',
      vertex: { module: mod, entryPoint: 'vs', buffers: [v] }, fragment: { module: mod, entryPoint: entry, targets },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: depthWrite, depthCompare: cmp } });
  };
  // Step 2: merged pass writes r32uint id0 AND depth with a single 'less' test — the
  // nearest box's id is what the depth test keeps. No separate depth-only pass A.
  const pipeId0 = raster('fsId0', [{ format: 'r32uint' }], true, 'less');
  const pipeId1 = raster('fsId1', [{ format: 'r32uint' }], true, 'less');
  const pipeDebug = raster('fsId0Debug', [{ format }], false, 'equal');
  const cmod = device.createShaderModule({ code: commonSrc + '\n' + computeHitSrc });
  const pipeCompute = device.createComputePipeline({ layout: 'auto', compute: { module: cmod, entryPoint: 'main' } });
  const culmod = device.createShaderModule({ code: commonSrc + '\n' + cullSrc });
  const pipeCull = device.createComputePipeline({ layout: 'auto', compute: { module: culmod, entryPoint: 'main' } });
  return { pipeId0, pipeId1, pipeDebug, pipeCompute, pipeCull };
}

function setup(gpu: RtGpu, plants: Float32Array, w: number, h: number): R1cPipes {
  const device = gpu.device;
  const mkbuf = (data: Float32Array, extra: GPUBufferUsageFlags = 0): GPUBuffer => {
    const b = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | extra });
    device.queue.writeBuffer(b, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
    gpu.mem.gpuBytes += data.byteLength; return b;
  };
  const n = plants.length / 8;
  const { rc, cc, ct } = buildCams(w, h, n);
  const rcBuf = mkbuf(rc, GPUBufferUsage.UNIFORM);
  const camBuf = mkbuf(cc, GPUBufferUsage.UNIFORM);
  const cullBuf = mkbuf(ct, GPUBufferUsage.UNIFORM);
  const boxBuf = mkbuf(plants);
  // Cull outputs + indirect args [indexCount=36, instanceCount=0, ...].
  const visibleBuf = device.createBuffer({ size: n * 4, usage: GPUBufferUsage.STORAGE });
  const argsBuf = device.createBuffer({ size: 20, usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  device.queue.writeBuffer(argsBuf, 0, new Uint32Array([36, 0, 0, 0, 0]));
  gpu.mem.gpuBytes += n * 4 + 20;
  const chkBuf = device.createBuffer({ size: 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  // 8 cube corners + 36 indices (12 triangles), shared by all instances.
  const corners = new Float32Array([
    0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1
  ]);
  // Outward-wound triangles (CCW seen from outside) so cullMode:'back' keeps every face,
  // including top/bottom: bottom -y, top +y, front -z, back +z, left -x, right +x.
  const indices = new Uint16Array([
    0,1,5, 0,5,4, 2,3,7, 2,7,6, 0,3,2, 0,2,1, 4,5,6, 4,6,7, 0,4,7, 0,7,3, 1,2,6, 1,6,5
  ]);
  const vbuf = mkbuf(corners, GPUBufferUsage.VERTEX);
  const ibuf = device.createBuffer({ size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(ibuf, 0, indices.buffer as ArrayBuffer);
  gpu.mem.gpuBytes += indices.byteLength;

  const tex = (format: GPUTextureFormat, usage: GPUTextureUsageFlags): GPUTexture => {
    const t = device.createTexture({ size: [w, h], format, usage });
    gpu.mem.gpuBytes += w * h * 4; return t;
  };
  const depthA = tex('depth24plus', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING);
  const depthB = tex('depth24plus', GPUTextureUsage.RENDER_ATTACHMENT);
  const id0 = tex('r32uint', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC);
  const id1 = tex('r32uint', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC);
  const outTex = tex('rgba16float', GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC);

  const { pipeId0, pipeId1, pipeDebug, pipeCompute, pipeCull } = makePipelines(device, gpu.format);

  const bg = (pipe: GPURenderPipeline | GPUComputePipeline, entries: GPUBindGroupEntry[]): GPUBindGroup =>
    device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries });
  const e01 = (): GPUBindGroupEntry[] => [
    { binding: 0, resource: { buffer: rcBuf } }, { binding: 1, resource: { buffer: boxBuf } },
    { binding: 3, resource: { buffer: visibleBuf } }
  ];
  const bgPeel = bg(pipeId0, e01());
  const bgId1 = bg(pipeId1, [...e01(), { binding: 2, resource: depthA.createView() }]);
  const bgCull = bg(pipeCull, [
    { binding: 0, resource: { buffer: cullBuf } }, { binding: 1, resource: { buffer: boxBuf } },
    { binding: 2, resource: { buffer: visibleBuf } }, { binding: 3, resource: { buffer: argsBuf } }
  ]);
  const bgCompute = bg(pipeCompute, [
    { binding: 0, resource: { buffer: camBuf } }, { binding: 1, resource: { buffer: boxBuf } },
    { binding: 2, resource: id0.createView() }, { binding: 3, resource: id1.createView() },
    { binding: 4, resource: outTex.createView() }, { binding: 5, resource: { buffer: chkBuf } }
  ]);
  return { boxBuf, rcBuf, camBuf, cullBuf, visibleBuf, argsBuf, chkBuf, n, vbuf, ibuf, depthA, depthB, id0, id1, outTex,
    pipeId0, pipeId1, pipeDebug, pipeCompute, pipeCull, bgPeel, bgId1, bgCompute, bgCull,
    timer: gpu.hasTs ? new GpuTimer(device) : null, ctx: gpu.ctx, format: gpu.format, w, h };
}

/** Read an r32uint texture back; return the ids and the both-miss fraction. */
async function readIds(gpu: RtGpu, tex: GPUTexture, w: number, h: number): Promise<Uint32Array> {
  const bpr = Math.ceil(w * 4 / 256) * 256;
  const buf = gpu.device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = gpu.device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: bpr }, [w, h]);
  gpu.device.queue.submit([enc.finish()]);
  await buf.mapAsync(GPUMapMode.READ);
  const src = new Uint32Array(buf.getMappedRange().slice(0));
  buf.unmap();
  const out = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) out.set(src.subarray(y * (bpr / 4), y * (bpr / 4) + w), y * w);
  return out;
}

/** rgba16float texture -> RGBA8 plate (headless WebGPU canvas screenshots are empty). */
async function readPlate(gpu: RtGpu, tex: GPUTexture, w: number, h: number): Promise<string> {
  const bpr = Math.ceil(w * 8 / 256) * 256;
  const buf = gpu.device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = gpu.device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: bpr }, [w, h]);
  gpu.device.queue.submit([enc.finish()]);
  await buf.mapAsync(GPUMapMode.READ);
  const src = new Uint16Array(buf.getMappedRange().slice(0));
  buf.unmap();
  const half = (u: number): number => {
    const s = (u & 0x8000) ? -1 : 1, e = (u >> 10) & 31, f = u & 1023;
    if (e === 0) return s * (f / 1024) * Math.pow(2, -14);
    return s * (1 + f / 1024) * Math.pow(2, e - 15);
  };
  const bytes = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const si = y * (bpr / 2) + x * 4, di = (y * w + x) * 4;
    for (let k = 0; k < 3; k++) bytes[di + k] = Math.max(0, Math.min(255, half(src[si + k]!) * 255));
    bytes[di + 3] = 255;
  }
  let bin = ''; for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

async function main(): Promise<void> {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const gpu = await initGpu(canvas);
  Object.assign(result, { info: gpu.info });
  const w = Math.max(16, Math.round(1920 * S)), h = Math.max(16, Math.round(1080 * S));
  canvas.width = w; canvas.height = h;
  const [cx, , cz] = CAMS[CAM] ?? CAMS.poc_ground!;
  say(`building ${SCENE} scene…`);
  let plants: Float32Array, counts: Record<string, number> = {};
  if (SCENE === 'policy') { const b = makePolicyScene(cx!, cz!); plants = b.box; counts = b.counts; }
  else if (SCENE === 'world') { const b = makeWorldScene(cx!, cz!); plants = b.box; counts = b.counts; }
  else plants = makePlants(N);
  say(`rasterizing ${plants.length / 8} boxes…`);
  await new Promise((r) => setTimeout(r, 0));
  const p = setup(gpu, plants, w, h);
  const { runFrames } = await import('./r1cFrame');
  const res = await runFrames(gpu, p, WARM, FRAMES);

  // K correctness: how many pixels have neither id0 nor id1 (the K=2 front set missed).
  const id0 = await readIds(gpu, p.id0, w, h);
  const id1 = await readIds(gpu, p.id1, w, h);
  let bothMiss = 0;
  for (let i = 0; i < id0.length; i++) if (id0[i] === 0xffffffff && id1[i] === 0xffffffff) bothMiss++;
  const plate = await readPlate(gpu, p.outTex, w, h);
  // Correctness: miss fraction over pixels with an id0; visible count from indirect args.
  const readU32 = async (buf: GPUBuffer, n: number): Promise<Uint32Array> => {
    const b = gpu.device.createBuffer({ size: n * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const e = gpu.device.createCommandEncoder(); e.copyBufferToBuffer(buf, 0, b, 0, n * 4);
    gpu.device.queue.submit([e.finish()]);
    await b.mapAsync(GPUMapMode.READ); const v = new Uint32Array(b.getMappedRange().slice(0)); b.unmap(); return v;
  };
  const chk = await readU32(p.chkBuf, 2);
  const args = await readU32(p.argsBuf, 5);
  const missGivenId0 = chk[0]! > 0 ? +(100 * chk[1]! / chk[0]!).toFixed(3) : 0;
  Object.assign(result, { done: true, scene: SCENE, cam: CAM, N: plants.length / 8, counts, w, h,
    passes: res, idBothMissPct: +(100 * bothMiss / id0.length).toFixed(2),
    cullVisible: args[1]!, cullPct: +(100 * args[1]! / (plants.length / 8)).toFixed(1),
    missGivenId0Pct: missGivenId0, id0Pixels: chk[0]!, plate, mem: gpu.mem.gpuBytes });
  say(`id0 ${res.id0.toFixed(3)} id1 ${res.id1.toFixed(3)} cull ${res.cull.toFixed(3)} C ${res.C.toFixed(3)} total ${res.total.toFixed(3)}; visible ${args[1]}; miss|id0 ${missGivenId0}%`);
}

main().catch(fail);
