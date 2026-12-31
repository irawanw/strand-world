/* r2IntMain.ts - R2 integration proof: raster id0/id1 (R1c peels) on a single-variant tree scene,
 * then march the hero atlas on the front ids. Reuses the accepted R1c raster shaders
 * unchanged; no variant metadata needed because every instance is the same pack.
 * Writes window.__RT = {done, plate, trees, marchMs}.
 */
import { GpuTimer, type RtGpu } from './gpu';
import { makeCam, project } from './camMath';
import type { AtlasTex } from './atlasTex';
import { readAccPlate, initR2Page } from './readPlate';
import { makeAccumulator, flightControls, present, type Pose } from './r2Raster';
import commonSrc from './shaders/common.wgsl?raw';
import rasterCommonSrc from './shaders/rasterCommon.wgsl?raw';
import peelSrc from './shaders/peel.wgsl?raw';
import marchSrc from './shaders/impostorMarch.wgsl?raw';
import blitSrc from './shaders/blit.wgsl?raw';
import blitAccSrc from './shaders/blitAcc.wgsl?raw';

const root = document.getElementById('info')!;
const say = (s: string): void => { root.textContent = s; };
const q = new URLSearchParams(location.search);
const W = 960, H = 540, R = 7.4;
const ACCUM = Number(q.get('accum') || 1);
const DIST = Number(q.get('dist') || 60);
const NTREE = Math.max(1, Math.min(120000, Number(q.get('n') || 28)));
const SPACING = Number(q.get('spacing') || 17); // forest grid step (metres); > 2R so boxes never overlap
// The box is the BAKE SPHERE CUBE (centre ± R). The crown is inside the bake radius by
// definition, so this is the only box that cannot clip it.
const BCY = R * 0.9;
const BH = R * 1.05; // bake ortho frustum half-extent; the crown can reach the cell edge
// Four demo cams: forest edge / above canopy / aerial / inside a clearing.
const DEMO_CAMS: Record<string, [number, number, number, number, number]> = {
  edge: [0, 2, DIST - 25, 0, 0],
  canopy: [0, 30, DIST - 30, 0, -0.3],
  aerial: [0, 110, DIST, 0, -1.25],
  clearing: [0, 2, DIST - 100, 0, 0]
};
const CAM = q.get('cam') || 'aerial';
const CAMY = Number(q.get('camY') || 6);
const PITCH = Number(q.get('pitch') || 0);
const POSE: [number, number, number, number, number] = DEMO_CAMS[CAM] ?? [0, CAMY, DIST, 0, PITCH];
const RUNG = q.get('rung') || 'b';
const RUNG_N: Record<string, number> = { b: 4, c: 5, d: 6 };
const PLAY = q.get('play') === '1';
const PLAY_ACC = 4; // frames accumulated per displayed frame in play mode (kills flicker)

const result: Record<string, unknown> = { done: false };
(window as unknown as Record<string, unknown>).__RT = result;
function fail(e: unknown): void {
  Object.assign(result, { done: true, error: String((e as Error)?.stack || e).slice(0, 600) });
  say('ERROR: ' + String((e as Error)?.message || e) + ' [gpu=' + typeof navigator.gpu + ' secure=' + isSecureContext + ']' + '\nNeeds WebGPU: Chrome/Edge 113+; about:gpu to check.');
  console.error('[r2int]', e);
}

/** Deterministic grid of tree boxes in front of the camera, Box = 8 floats per instance. */
function makeScene(): Float32Array {
  const cols = Math.ceil(Math.sqrt(NTREE));
  const out = new Float32Array(NTREE * 8);
  const u32 = new Uint32Array(out.buffer);
  let i = 0;
  for (let iz = 0; iz < NTREE && i < NTREE; iz++) for (let ix = 0; ix < cols && i < NTREE; ix++) {
    // Jittered forest grid (hashed, deterministic); nearest row ~20 m in front of the camera.
    const jx = ((Math.imul(ix + 1, 0x9e3779b1) ^ Math.imul(iz + 7, 0x85ebca6b)) >>> 0) / 4294967296 - 0.5;
    const jz = ((Math.imul(ix + 3, 0xc2b2ae35) ^ Math.imul(iz + 11, 0x27d4eb2f)) >>> 0) / 4294967296 - 0.5;
    const x = (ix - (cols - 1) / 2) * SPACING + jx * SPACING * 0.6;
    const z = DIST - 20 - iz * SPACING + jz * SPACING * 0.6;
    const o = i * 8;
    // Bake sphere cube: centre (x, BCY, z) ± R in every axis. u32 id written as bit pattern.
    out.set([x - BH, BCY - BH, z - BH], o); u32[o + 3] = i;
    out.set([x + BH, BCY + BH, z + BH], o + 4);
    i++;
  }
  return out;
}

interface IntPipes {
  n: number; vbuf: GPUBuffer; ibuf: GPUBuffer; accBuf: GPUBuffer; flagsBuf: GPUBuffer;
  rcBuf: GPUBuffer; ccBuf: GPUBuffer; outTex: GPUTexture;
  blitPipe: GPURenderPipeline; blitBg: GPUBindGroup;
  accBlitPipe: GPURenderPipeline; accBlitBg: GPUBindGroup; accUniform: GPUBuffer;
  id0: GPUTexture; id1: GPUTexture; depthA: GPUTexture; depthB: GPUTexture;
  pipeId0: GPURenderPipeline; pipeId1: GPURenderPipeline;
  pipeMarch: GPUComputePipeline; pipeAcc: GPUComputePipeline;
  bgPeel: GPUBindGroup; bgId1: GPUBindGroup; bgMarch: GPUBindGroup; bgAcc: GPUBindGroup;
}

/** Two canvas-blit pipelines: single-frame texture and N-frame accumulated buffer. */
function makeBlit(gpu: RtGpu, outTex: GPUTexture, accBuf: GPUBuffer, samp: GPUSampler) {
  const d = gpu.device;
  const mk = (code: string, entry: string): GPURenderPipeline => {
    const m = d.createShaderModule({ code });
    return d.createRenderPipeline({ layout: 'auto',
      vertex: { module: m, entryPoint: 'vs' }, fragment: { module: m, entryPoint: entry, targets: [{ format: gpu.format }] },
      primitive: { topology: 'triangle-list' } });
  };
  const blitPipe = mk(blitSrc, 'fs');
  const blitBg = d.createBindGroup({ layout: blitPipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: outTex.createView() }, { binding: 1, resource: samp } ]});
  const accBlitPipe = mk(blitAccSrc, 'fs');
  const u = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  // P = { n: f32, width: u32, height: u32, pad } — width/height are u32 in WGSL, so write
  // their integer bits, not float 960/540 (whose bits would be ~1.1e9 -> out-of-bounds reads).
  const pu = new ArrayBuffer(16);
  new Float32Array(pu)[0] = PLAY_ACC;
  new Uint32Array(pu)[1] = W; new Uint32Array(pu)[2] = H;
  d.queue.writeBuffer(u, 0, pu);
  const accBlitBg = d.createBindGroup({ layout: accBlitPipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: accBuf } }, { binding: 1, resource: { buffer: u } } ]});
  return { blitPipe, blitBg, accBlitPipe, accBlitBg, accUniform: u };
}

/** Build the raster peels, the march pipeline and the accumulator (all bindings once). */
function setup(gpu: RtGpu, boxes: Float32Array, cam: ReturnType<typeof makeCam>, atlasA: AtlasTex, atlasB: AtlasTex): IntPipes {
  const d = gpu.device, n = boxes.length / 8;
  const mk = (a: Float32Array | Uint32Array, extra = 0): GPUBuffer => {
    const b = d.createBuffer({ size: a.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | extra });
    d.queue.writeBuffer(b, 0, a.buffer as ArrayBuffer, a.byteOffset, a.byteLength); return b;
  };
  const rc = new Float32Array(20); rc.set(cam.viewProj, 0); rc.set([POSE[0], POSE[1], POSE[2]], 16);
  const cc = new Float32Array(20); cc.set(cam.invViewProj, 0); cc.set([W, H, 10000, 0], 16);
  const rcBuf = mk(rc, GPUBufferUsage.UNIFORM), ccBuf = mk(cc, GPUBufferUsage.UNIFORM), boxBuf = mk(boxes);
  const visible = new Uint32Array(n); for (let i = 0; i < n; i++) visible[i] = i;
  const visBuf = mk(visible);
  const corners = new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1]);
  const indices = new Uint16Array([0,1,5, 0,5,4, 2,3,7, 2,7,6, 0,3,2, 0,2,1, 4,5,6, 4,6,7, 0,4,7, 0,7,3, 1,2,6, 1,6,5]);
  const vbuf = mk(corners, GPUBufferUsage.VERTEX);
  const ibuf = d.createBuffer({ size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
  d.queue.writeBuffer(ibuf, 0, indices.buffer as ArrayBuffer);
  const tex = (f: GPUTextureFormat, u: GPUTextureUsageFlags): GPUTexture => d.createTexture({ size: [W, H], format: f, usage: u });
  const depthA = tex('depth24plus', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING);
  const depthB = tex('depth24plus', GPUTextureUsage.RENDER_ATTACHMENT);
  const id0 = tex('r32uint', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC);
  const id1 = tex('r32uint', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC);
  const outTex = tex('rgba16float', GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING);
  const flags = mk(new Uint32Array([1, RUNG_N[RUNG] ?? 4, 0, 1]), GPUBufferUsage.UNIFORM);
  const flagsBuf = flags;
  // Imp is 24 logical bytes but WGSL rounds the struct to its 16-byte alignment (32 B).
  const imp = mk(new Float32Array([0, R * 0.9, 0, R, 8, 320, 0, 0]), GPUBufferUsage.UNIFORM);

  const rm = d.createShaderModule({ code: commonSrc + '\n' + rasterCommonSrc + '\n' + peelSrc });
  const vlayout: GPUVertexBufferLayout = { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] };
  const raster = (entry: string): GPURenderPipeline => d.createRenderPipeline({ layout: 'auto',
    vertex: { module: rm, entryPoint: 'vs', buffers: [vlayout] },
    fragment: { module: rm, entryPoint: entry, targets: [{ format: 'r32uint' }] },
    primitive: { topology: 'triangle-list', cullMode: 'back' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' } });
  const pipeId0 = raster('fsId0'), pipeId1 = raster('fsId1');
  const bgPeel = d.createBindGroup({ layout: pipeId0.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: rcBuf } }, { binding: 1, resource: { buffer: boxBuf } },
    { binding: 3, resource: { buffer: visBuf } } ]});
  const bgId1 = d.createBindGroup({ layout: pipeId1.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: rcBuf } }, { binding: 1, resource: { buffer: boxBuf } },
    { binding: 2, resource: depthA.createView() }, { binding: 3, resource: { buffer: visBuf } } ]});

  const mm = d.createShaderModule({ code: commonSrc + '\n' + marchSrc });
  const pipeMarch = d.createComputePipeline({ layout: 'auto', compute: { module: mm, entryPoint: 'main' } });
  const bgMarch = d.createBindGroup({ layout: pipeMarch.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: ccBuf } }, { binding: 1, resource: { buffer: boxBuf } },
    { binding: 2, resource: outTex.createView() }, { binding: 3, resource: atlasA.tex.createView() },
    { binding: 4, resource: atlasB.tex.createView() }, { binding: 5, resource: atlasA.samp },
    { binding: 6, resource: { buffer: imp } }, { binding: 7, resource: { buffer: flags } },
    { binding: 8, resource: { buffer: d.createBuffer({ size: 128, usage: GPUBufferUsage.STORAGE }) } },
    { binding: 9, resource: id0.createView() }, { binding: 10, resource: id1.createView() } ]});

  const acc = makeAccumulator(d, W, H, outTex);
  const { pipe: pipeAcc, bg: bgAcc, accBuf } = acc;
  const blit = makeBlit(gpu, outTex, accBuf, atlasA.samp);
  return { n, vbuf, ibuf, accBuf, flagsBuf, rcBuf, ccBuf, outTex, ...blit,
    id0, id1, depthA, depthB, pipeId0, pipeId1, pipeMarch, pipeAcc, bgPeel, bgId1, bgMarch, bgAcc };
}

/** Count non-empty id0 pixels (debug: is the raster peel producing ids at all?). */
async function countIds(gpu: RtGpu, tex: GPUTexture): Promise<number> {
  const bpr = Math.ceil(W * 4 / 256) * 256;
  const rb = gpu.device.createBuffer({ size: bpr * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const e = gpu.device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: tex }, { buffer: rb, bytesPerRow: bpr }, [W, H]);
  gpu.device.queue.submit([e.finish()]);
  await rb.mapAsync(GPUMapMode.READ);
  const src = new Uint32Array(rb.getMappedRange().slice(0)); rb.unmap();
  let n = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (src[y * (bpr / 4) + x] !== 0xffffffff) n++;
  (globalThis as unknown as Record<string, unknown>).__ID_SAMPLE = {
    n, centre: src[270 * (bpr / 4) + 480], corner: src[5 * (bpr / 4) + 5], left: src[270 * (bpr / 4) + 100]
  };
  return n;
}

/** One frame: two raster peels -> march on front ids -> accumulate. */
function frame(gpu: RtGpu, p: IntPipes, timer: GpuTimer | null, timed: boolean, fi: number): void {
  const d = gpu.device, enc = d.createCommandEncoder();
  d.queue.writeBuffer(p.flagsBuf, 8, new Uint32Array([fi])); // stochastic seed per frame
  const pass = (id: GPUTexture, depth: GPUTexture): GPURenderPassDescriptor => ({
    colorAttachments: [{ view: id.createView(), clearValue: { r: 0xffffffff, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }],
    depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
  const p0 = enc.beginRenderPass(pass(p.id0, p.depthA));
  p0.setPipeline(p.pipeId0); p0.setBindGroup(0, p.bgPeel);
  p0.setVertexBuffer(0, p.vbuf); p0.setIndexBuffer(p.ibuf, 'uint16'); p0.drawIndexed(36, p.n, 0, 0, 0); p0.end();
  const p1 = enc.beginRenderPass(pass(p.id1, p.depthB));
  p1.setPipeline(p.pipeId1); p1.setBindGroup(0, p.bgId1);
  p1.setVertexBuffer(0, p.vbuf); p1.setIndexBuffer(p.ibuf, 'uint16'); p1.drawIndexed(36, p.n, 0, 0, 0); p1.end();
  const cd: GPUComputePassDescriptor = {};
  if (timer && timed) cd.timestampWrites = timer.slot('march');
  const cp = enc.beginComputePass(cd);
  cp.setPipeline(p.pipeMarch); cp.setBindGroup(0, p.bgMarch);
  cp.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8));
  cp.setPipeline(p.pipeAcc); cp.setBindGroup(0, p.bgAcc);
  cp.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8)); cp.end();
  if (timer && timed) timer.resolve(enc);
  d.queue.submit([enc.finish()]);
}

/** Upload a new camera pose to the raster + march uniforms. */
function writeCam(gpu: RtGpu, p: IntPipes, c: ReturnType<typeof makeCam>, pose: Pose): void {
  const rc = new Float32Array(20); rc.set(c.viewProj, 0); rc.set([pose[0], pose[1], pose[2]], 16);
  const cc = new Float32Array(20); cc.set(c.invViewProj, 0); cc.set([W, H, 10000, 0], 16);
  gpu.device.queue.writeBuffer(p.rcBuf, 0, rc.buffer);
  gpu.device.queue.writeBuffer(p.ccBuf, 0, cc.buffer);
}

/** rAF loop for the playable demo: move camera, raster+march, blit to canvas. */
async function playLoop(gpu: RtGpu, p: IntPipes, step: (dt: number) => Pose): Promise<void> {
  let last = performance.now(), checked = false, tick = 0, lastMove = 0;
  let prev: Pose = [0, 0, 0, 0, 0], first = true;
  const loop = (): void => {
    const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
    const pose = step(dt);
    // D7: deterministic (nearest frame, fixed thr, 1 sample) while moving; stochastic + 4-frame
    // accumulation only after the camera has been still for >= 300 ms.
    const moved = first || pose.some((v, i) => Math.abs(v - prev[i]!) > 1e-4);
    first = false; prev = [...pose] as Pose;
    if (moved) lastMove = now;
    // Single stable mode: the reference's deterministic nearest-frame march. Switching between
    // deterministic and stochastic on a 300 ms dwell made the crowns visibly POP while flying.
    // TAAU (R5) will fix moving-frame noise properly; here a fixed mode is the clean choice.
    const n = PLAY_ACC;
    gpu.device.queue.writeBuffer(p.flagsBuf, 4, new Uint32Array([4]));
    // P = { n: f32, w: u32, h: u32, pad } — n must be a FLOAT (writing u32 bits would read
    // as a ~1e-45 denormal and acc/n overflows to white). Use a mixed view of one buffer.
    const ab = new ArrayBuffer(16);
    new Float32Array(ab)[0] = n;
    new Uint32Array(ab)[1] = W; new Uint32Array(ab)[2] = H;
    gpu.device.queue.writeBuffer(p.accUniform, 0, ab);
    result.mode = now - lastMove < 300 ? 'moving' : 'still';
    result.frames = tick;
    say(`FLY ${p.n} trees | frame ${tick} | ${result.mode} | WASD move Q/E height arrows look Shift boost`);
    writeCam(gpu, p, makeCam(pose, W, H), pose);
    gpu.device.queue.writeBuffer(p.accBuf, 0, new Float32Array(W * H * 4));
    for (let j = 0; j < n; j++) frame(gpu, p, null, false, tick * n + j);
    tick++;
    const enc = gpu.device.createCommandEncoder();
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: gpu.ctx.getCurrentTexture().createView(),
      clearValue: { r: 0.35, g: 0.5, b: 0.75, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
    rp.setPipeline(p.accBlitPipe); rp.setBindGroup(0, p.accBlitBg); rp.draw(3); rp.end();
    gpu.device.queue.submit([enc.finish()]);
    if (!checked) { checked = true; void checkRender(gpu, p); }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

/** One-shot diagnostic: count non-sky pixels in the march output (headless screenshots are blank). */
async function checkRender(gpu: RtGpu, p: IntPipes): Promise<void> {
  const rb = gpu.device.createBuffer({ size: W * H * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const e = gpu.device.createCommandEncoder();
  e.copyBufferToBuffer(p.accBuf, 0, rb, 0, W * H * 16);
  gpu.device.queue.submit([e.finish()]);
  await rb.mapAsync(GPUMapMode.READ);
  const src = new Float32Array(rb.getMappedRange().slice(0)); rb.unmap();
  let nonSky = 0;
  for (let i = 0; i < W * H; i++) if (Math.abs(src[i * 4]! / PLAY_ACC - 0.35) + Math.abs(src[i * 4 + 1]! / PLAY_ACC - 0.5) + Math.abs(src[i * 4 + 2]! / PLAY_ACC - 0.75) > 0.05) nonSky++;
  result.renderCheck = { nonSky, total: W * H };
  result.plate = await readAccPlate(gpu, p.accBuf, W, H, PLAY_ACC);
}

async function main(): Promise<void> {
  if (!navigator.gpu) throw new Error('WebGPU not available in this browser');
  say('loading atlas…');
  const { gpu, albedo, depth, cam } = await initR2Page(W, H, POSE);
  const p = setup(gpu, makeScene(), cam, albedo, depth);
  if (PLAY) {
    result.done = true; result.mode = 'play'; result.trees = p.n;
    say(`FLY ${p.n} trees | WASD move | Q/E height | arrows or drag look | Shift boost`);
    playLoop(gpu, p, flightControls([0, CAMY, DIST, 0, PITCH]));
    return;
  }
  const timer = gpu.hasTs ? new GpuTimer(gpu.device) : null;
  const times: number[] = [];
  for (let f = 0; f < ACCUM; f++) {
    const timed = timer !== null && f >= ACCUM - 20;
    frame(gpu, p, timer, timed, f);
    if (timer && timed) { const ms = await timer.collect(); if (ms?.march !== undefined) times.push(ms.march); }
  }
  present(gpu, p.blitPipe, p.blitBg);
  const plate = await readAccPlate(gpu, p.accBuf, W, H, ACCUM);
  const [px, py] = project(cam, [0, R * 0.9, DIST - 10], W, H);
  const id0Hits = await countIds(gpu, p.id0), id1Hits = await countIds(gpu, p.id1);
  Object.assign(result, { done: true, W, H, plate, trees: p.n, cx: px, cy: py, id0Hits, id1Hits,
    marchMs: times.length ? times.sort((a,b)=>a-b)[Math.floor(times.length/2)] : 0 });
  say(`r2int: ${p.n} trees, march ${result.marchMs} ms`);
}

main().catch(fail);
