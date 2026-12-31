/* main.ts - R1 rtlab boot: device, scene, BVH, trace + blit pipelines, frame loop.
 * Writes window.__RT = {done, info, buildMs, nodeCount, maxDepth, gpu, fps, ...}.
 * Query params: n (plants), s (render scale), cam (POC_CAMS name), frames (default 150),
 * warm (default 30), info (=1 dump adapter only).
 * Invariants: 30 warm-up + N measured frames; timestamp medians; ms from queries, not fps.
 * Functions kept short (<=70 code lines, CODE_RULES §4a).
 */
import { initGpu, GpuTimer, type RtGpu } from './gpu';
import { makePlants, makePolicyScene, makeWorldScene } from './scene';
import { buildBvh } from './bvh';
import { buildBvhSah } from './bvhSah';
import { buildBvh4 } from './bvh4';
import { buildTwoLevel } from './bvhTwo';
import commonSrc from './shaders/common.wgsl?raw';
import traceSrc from './shaders/trace.wgsl?raw';
import trace4Src from './shaders/trace4.wgsl?raw';
import traceTwoSrc from './shaders/traceTwo.wgsl?raw';
import blitSrc from './shaders/blit.wgsl?raw';

const root = document.getElementById('info')!;
const say = (s: string): void => { root.textContent = s; };
const q = new URLSearchParams(location.search);
const N = Number(q.get('n') || 30000);
const S = Number(q.get('s') || 0.67);
const FRAMES = Number(q.get('frames') || 150);
const WARM = Number(q.get('warm') || 30);
const CAM = q.get('cam') || 'poc_oak';
const SCENE = q.get('scene') || 'uniform';   // uniform | policy | world
const BVH = q.get('bvh') || 'morton';        // morton | sah | bvh4 | two (R1 REDO f.1/f.2/f.3)
const STATS = q.get('stats') === '1';
const DBG = q.get('dbg') || '';              // 'visits' = heat-map plate
const INFO_ONLY = q.get('info') === '1';

// Cameras [x, y, z, yaw, pitch]. `forest` is eye 1.7 m INSIDE the field looking along it;
// `aerial` is top-down over the whole 1 km square. The 4 judge cams come from worldPoc.
// Yaw 0 faces -Z; pitch + looks up. Field centre (WORLD_POC): x -3450..-2450, z -1200..-200.
const CAMS: Record<string, [number, number, number, number, number]> = {
  forest: [-2950, 1.7, -700, 0, 0],        // eye inside the field, looking north (-Z)
  aerial: [-2950, 1400, -700, 0, -1.5707], // top-down over the square
  // the 4 judge cams (worldPoc POC_CAMS), recentred near the field for the lab
  poc_ground: [-2950, 1.7, -650, 0, -0.05],
  poc_meadow: [-3000, 1.7, -600, 0.4, 0.05],
  poc_aerial: [-2950, 1400, -700, 0, -1.5707],
  poc_oak: [-2900, 2, -500, -0.5, 0]
};

const result: Record<string, unknown> = { done: false };
(window as unknown as Record<string, unknown>).__RT = result;

function fail(e: unknown): void {
  Object.assign(result, { done: true, error: String((e as Error)?.stack || e).slice(0, 600) });
  say('ERROR ' + e);
  console.error('[rtlab]', e);
}

function pct(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;
}

/** Cam uniform: 24 floats (96 B), layout = common.wgsl Cam. */
function makeCam(w: number, h: number): Float32Array {
  const c = new Float32Array(24);
  const [px, py, pz, yaw, pitch] = CAMS[CAM] ?? CAMS.poc_oak!;
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  c.set([px!, py!, pz!, Math.tan((70 * Math.PI / 180) / 2)], 0);
  c.set([-sy * cp, sp, -cy * cp, w / h], 4);            // fwd
  c.set([cy, 0, -sy, w], 8);                             // right
  c.set([sy * sp, cp, cy * sp, h], 12);                   // up
  c.set([0, 0, 0, 2000], 16);                            // jitter, frame, tMax
  c.set([0.4, 0.8, -0.45, DBG === 'visits' ? 1 : 0], 20); // sunDir, pad0 = visits heat-map flag
  return c;
}

interface Pipes {
  camBuf: GPUBuffer; camData: Float32Array; tracePipe: GPUComputePipeline;
  traceBg: GPUBindGroup; blitPipe: GPURenderPipeline; blitBg: GPUBindGroup;
  timer: GpuTimer | null; canvasCtx: GPUCanvasContext; outTex: GPUTexture;
  statsBuf: GPUBuffer;
}

let readTex: GPUTexture | null = null;

/** Upload buffers + build both pipelines and their bind groups. nodeData is the BVH2 or
 *  BVH4 node array; traceSource is the matching WGSL (trace.wgsl or trace4.wgsl). */
function setup(gpu: RtGpu, nodeData: Float32Array, plants: Float32Array, traceSource: string, w: number, h: number, extraBuf?: Uint32Array): Pipes {
  const device = gpu.device;
  const buf = (data: Float32Array | Uint32Array, extra: GPUBufferUsageFlags = 0): GPUBuffer => {
    const b = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | extra });
    device.queue.writeBuffer(b, 0, data as BufferSource);
    gpu.mem.gpuBytes += data.byteLength;
    return b;
  };
  const camData = makeCam(w, h);
  const camBuf = buf(camData, GPUBufferUsage.UNIFORM);
  const nodeBuf = buf(nodeData);
  const boxBuf = buf(plants);
  const statsBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  gpu.mem.gpuBytes += 16;
  const outTex = device.createTexture({
    size: [w, h], format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC
  });
  gpu.mem.gpuBytes += w * h * 8;

  // Compile the stats atomics OUT of timing runs: ~1M atomics/frame to one address
  // serializes the GPU (the playbook's visits-counter trap). WGSL has no preprocessor, so
  // strip the `// @STATS@` marker lines via JS when this is not a stats run.
  const statsOn = STATS || DBG === 'visits';
  const traceCode = traceSource.split('\n').flatMap((l) => {
    if (!l.includes('// @STATS@')) return [l];
    return statsOn ? [l.replace(/\/\/ @STATS@ /, '')] : [];
  }).join('\n');
  const shaderCode = commonSrc + '\n' + traceCode;
  const tracePipe = device.createComputePipeline({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code: shaderCode }), entryPoint: 'main' }
  });
  const traceEntries: GPUBindGroupEntry[] = [
    { binding: 0, resource: { buffer: camBuf } }, { binding: 1, resource: { buffer: nodeBuf } },
    { binding: 2, resource: { buffer: boxBuf } }, { binding: 3, resource: outTex.createView() },
    { binding: 4, resource: { buffer: statsBuf } }
  ];
  if (extraBuf) traceEntries.push({ binding: 5, resource: { buffer: buf(extraBuf) } });
  const traceBg = device.createBindGroup({ layout: tracePipe.getBindGroupLayout(0), entries: traceEntries });
  const blitMod = device.createShaderModule({ code: blitSrc });
  const blitPipe = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module: blitMod, entryPoint: 'vs' },
    fragment: { module: blitMod, entryPoint: 'fs', targets: [{ format: gpu.format }] },
    primitive: { topology: 'triangle-list' }
  });
  const blitBg = device.createBindGroup({
    layout: blitPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }) },
      { binding: 1, resource: outTex.createView() }
    ]
  });
  readTex = outTex;
  return { camBuf, camData, tracePipe, traceBg, blitPipe, blitBg, outTex, statsBuf,
    timer: gpu.hasTs ? new GpuTimer(device) : null, canvasCtx: gpu.ctx };
}

/** Halton(2,3) sub-pixel jitter for frame `i` in [0,8). */
function halton(i: number, b: number): number {
  let f = 1, r = 0, x = i;
  while (x > 0) { f /= b; r += f * (x % b); x = Math.floor(x / b); }
  return r;
}

/** rgba16float half -> float32 (IEEE 754 half). */
function half(h: number): number {
  const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 31, f = h & 1023;
  if (e === 0) return s * (f / 1024) * Math.pow(2, -14);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * (1 + f / 1024) * Math.pow(2, e - 15);
}

/** Read the trace texture back into RGBA8 bytes (headless WebGPU canvas screenshots are
 *  empty under --disable-vulkan-surface, so a plate must come from the texture itself). */
async function readback(gpu: RtGpu, w: number, h: number): Promise<Uint8ClampedArray> {
  const bpr = Math.ceil(w * 8 / 256) * 256;
  const buf = gpu.device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = gpu.device.createCommandEncoder();
  // outTex is recreated in setup(); stash it on Pipes instead. See readTex.
  enc.copyTextureToBuffer({ texture: readTex! }, { buffer: buf, bytesPerRow: bpr }, [w, h]);
  gpu.device.queue.submit([enc.finish()]);
  await buf.mapAsync(GPUMapMode.READ);
  const src = new Uint16Array(buf.getMappedRange().slice(0));
  buf.unmap();
  const out = new Uint8ClampedArray(w * h * 4);
  let mx = 0, nz = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const si = y * (bpr / 2) + x * 4, di = (y * w + x) * 4;
    out[di] = Math.max(0, Math.min(255, half(src[si]!) * 255));
    out[di + 1] = Math.max(0, Math.min(255, half(src[si + 1]!) * 255));
    out[di + 2] = Math.max(0, Math.min(255, half(src[si + 2]!) * 255));
    out[di + 3] = 255;
    mx = Math.max(mx, out[di]!, out[di + 1]!, out[di + 2]!);
    if (out[di]! + out[di + 1]! + out[di + 2]! > 0) nz++;
  }
  (window as unknown as Record<string, unknown>).__RT_READBACK = { maxChannel: mx, nonzeroPx: nz, total: w * h };
  return out;
}

/** Read the atomic stats buffer: [0] node visits, [1] box tests (summed over all frames). */
async function readStats(gpu: RtGpu, p: Pipes, w: number, h: number): Promise<{ visits: number; boxTests: number; perRay: number; frames: number }> {
  const buf = gpu.device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = gpu.device.createCommandEncoder();
  enc.copyBufferToBuffer(p.statsBuf, 0, buf, 0, 16);
  gpu.device.queue.submit([enc.finish()]);
  await buf.mapAsync(GPUMapMode.READ);
  const u = new Uint32Array(buf.getMappedRange().slice(0));
  buf.unmap();
  const frames = WARM + FRAMES;
  const perRay = frames > 0 ? u[0]! / (frames * w * h) : 0;
  return { visits: u[0]!, boxTests: u[1]!, perRay, frames };
}

interface FrameResult { trace: number; blit: number; raysPerS: number; fps: { median: number; p50: number; p95: number }; samples: number }

/** Warm-up then measured frames; timestamp medians + rAF deltas. */
function runFrames(gpu: RtGpu, p: Pipes, w: number, h: number): Promise<FrameResult> {
  const device = gpu.device;
  const traceMs: number[] = [], blitMs: number[] = [], frameMs: number[] = [];
  let frame = 0, lastRaf = performance.now();
  const total = WARM + FRAMES;
  return new Promise((resolve) => {
    const tick = async (): Promise<void> => {
      const now = performance.now();
      if (frame >= WARM && frame < total) frameMs.push(now - lastRaf);
      lastRaf = now;
      const ph = frame % 8;
      p.camData[16] = halton(ph + 1, 2) - 0.5;
      p.camData[17] = halton(ph + 1, 3) - 0.5;
      p.camData[18] = frame;
      device.queue.writeBuffer(p.camBuf, 0, p.camData.buffer as ArrayBuffer, p.camData.byteOffset, p.camData.byteLength);
      const enc = device.createCommandEncoder();
      const timed = !!p.timer && frame >= WARM;
      const td: GPUComputePassDescriptor = {};
      if (timed) td.timestampWrites = p.timer!.slot('trace');
      const cp = enc.beginComputePass(td);
      cp.setPipeline(p.tracePipe); cp.setBindGroup(0, p.traceBg);
      cp.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); cp.end();
      const rd: GPURenderPassDescriptor = {
        colorAttachments: [{ view: p.canvasCtx.getCurrentTexture().createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }]
      };
      if (timed) rd.timestampWrites = p.timer!.slot('blit');
      const rp = enc.beginRenderPass(rd);
      rp.setPipeline(p.blitPipe); rp.setBindGroup(0, p.blitBg); rp.draw(3); rp.end();
      if (timed) p.timer!.resolve(enc);
      device.queue.submit([enc.finish()]);
      let ms: Record<string, number> | null = null;
      if (timed) ms = await p.timer!.collect();
      if (ms) { if (ms.trace !== undefined) traceMs.push(ms.trace); if (ms.blit !== undefined) blitMs.push(ms.blit); }
      frame++;
      if (frame < total) requestAnimationFrame(tick);
      else {
        const med = (a: number[]): number => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)]! : 0; };
        const fm = [...frameMs].sort((a, b) => a - b);
        const trace = med(traceMs);
        resolve({ trace, blit: med(blitMs), raysPerS: trace > 0 ? Math.round(w * h / (trace / 1000)) : 0,
          fps: { median: med(frameMs), p50: pct(fm, 0.5), p95: pct(fm, 0.95) }, samples: traceMs.length });
      }
    };
    requestAnimationFrame(tick);
  });
}

async function main(): Promise<void> {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const gpu = await initGpu(canvas);
  Object.assign(result, { info: gpu.info });
  if (INFO_ONLY) {
    Object.assign(result, { done: true });
    say(JSON.stringify(gpu.info, null, 1));
    return;
  }
  const w = Math.max(16, Math.round(1920 * S)), h = Math.max(16, Math.round(1080 * S));
  canvas.width = w; canvas.height = h;
  const cam = CAMS[CAM] ?? CAMS.poc_oak!;
  say(`building scene ${SCENE} N=${N}…`);
  const t0 = performance.now();
  let plants: Float32Array, counts: Record<string, number> = {};
  if (SCENE === 'policy') { const b = makePolicyScene(cam[0]!, cam[2]!); plants = b.box; counts = b.counts; }
  else if (SCENE === 'world') { const b = makeWorldScene(cam[0]!, cam[2]!); plants = b.box; counts = b.counts; }
  else plants = makePlants(N);
  let nodeData: Float32Array, nodeCount: number, maxDepth: number, traceSource: string;
  let extraBuf: Uint32Array | undefined;
  if (BVH === 'bvh4') {
    const b4 = buildBvh4(buildBvh(plants));
    nodeData = b4.nodes; nodeCount = b4.nodeCount; maxDepth = b4.maxDepth; traceSource = trace4Src;
  } else if (BVH === 'two') {
    const t = buildTwoLevel(plants);
    nodeData = t.nodes; nodeCount = t.nodeCount; maxDepth = 30; traceSource = traceTwoSrc;
    extraBuf = t.cellDesc;
    Object.assign(result, { cells: t.cells });
  } else {
    const b2 = BVH === 'sah' ? buildBvhSah(plants) : buildBvh(plants);
    nodeData = b2.nodes; nodeCount = b2.nodeCount; maxDepth = b2.maxDepth; traceSource = traceSrc;
  }
  const buildMs = performance.now() - t0;
  Object.assign(result, { scene: SCENE, bvh: BVH, cam, counts, N: plants.length / 8, S, w, h,
    buildMs: +buildMs.toFixed(1), nodeCount, maxDepth });
  say(`built ${nodeCount} nodes in ${buildMs.toFixed(0)} ms; piping…`);
  await new Promise((r) => setTimeout(r, 0));
  const pipes = setup(gpu, nodeData, plants, traceSource, w, h, extraBuf);
  say(`tracing ${FRAMES} frames…`);
  const r = await runFrames(gpu, pipes, w, h);
  let plate = '';
  try {
    const bytes = await readback(gpu, w, h);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
    plate = btoa(bin);
  } catch (e) { console.error('[rtlab] readback failed', e); }
  const rb = (window as unknown as Record<string, { maxChannel: number; nonzeroPx: number; total: number } | undefined>).__RT_READBACK;
  const stats = STATS || DBG === 'visits' ? await readStats(gpu, pipes, w, h) : null;
  Object.assign(result, { done: true, w, h, plate, readback: rb ?? null, stats,
    gpu: { trace: r.trace, blit: r.blit, samples: r.samples },
    raysPerS: r.raysPerS, fps: r.fps, mem: gpu.mem.gpuBytes });
  say(`trace ${r.trace.toFixed(3)} ms  blit ${r.blit.toFixed(3)} ms  rays/s ${r.raysPerS}`);
}

main().catch(fail);
