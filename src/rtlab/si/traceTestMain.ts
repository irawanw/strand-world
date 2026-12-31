/* traceTestMain.ts - P1 gate harness: build the oak accel, trace 1e6 rays on the 3060 with
 * trace.wgsl, and compare (instance, primitive, t) against tools/si/traceOracle.ts (CPU f64).
 * Inputs: URL ?n=<rays> &mode=primary|shadow|ao &limit=<parts> &iters=<timed dispatches>.
 * Outputs: window.__P1 = {done, agree, maxRelT, ...}. No SI image is written or published.
 * Invariants: rays and oracle use the SAME buffers; shadow mode breaks on first hit; the
 * closed test box (kind 3) gets a separate leak set that must report 0 misses. */
import { initGpu, GpuTimer } from '../gpu';
import traceSrc from '../shaders/si/trace.wgsl?raw';
import { readMtree } from './mtree';
import { buildAccel, type GpuAccel } from './accel';
import { traceOracle, type Hit } from '../../../tools/si/traceOracle';

const q = new URLSearchParams(location.search);
const N = Number(q.get('n') || 1000000);
const MODE = q.get('mode') || 'primary';
const LIMIT = q.get('limit') ? Number(q.get('limit')) : undefined;
const ITERS = Number(q.get('iters') || 3);
const result: Record<string, unknown> = { done: false };
(window as unknown as Record<string, unknown>).__P1 = result;
const out = document.getElementById('out')!;
const say = (s: string): void => { out.textContent = s; console.log('[P1]', s); };

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/** Ray buffer: [ox,oy,oz,tmin, dx,dy,dz,tmax] (32 B). */
function makeRays(accel: GpuAccel): Float32Array {
  const r = rng(0x5051 + MODE.length * 977);
  const rays = new Float32Array(N * 8);
  // plant AABB union for primary targets
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const tb = new Uint32Array(accel.tlasBoxes.buffer);
  for (let i = 0; i < accel.tlasBoxes.length / 8; i++) {
    if (tb[i * 8 + 3]! >= accel.stats.parts - 3) continue; // skip terrain / closed box
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, accel.tlasBoxes[i * 8 + k]!); hi[k] = Math.max(hi[k]!, accel.tlasBoxes[i * 8 + 4 + k]!); }
  }
  const sunAz = 180 * Math.PI / 180, sunEl = 38 * Math.PI / 180;
  const sun = [Math.cos(sunEl) * Math.sin(sunAz), Math.sin(sunEl), -Math.cos(sunEl) * Math.cos(sunAz)];
  for (let i = 0; i < N; i++) {
    let o: number[], d: number[];
    if (MODE === 'primary') {
      const a = r() * Math.PI * 2, e = Math.acos(2 * r() - 1), rad = 24 + r() * 18;
      o = [Math.sin(e) * Math.cos(a) * rad, 6 + Math.cos(e) * rad * 0.5, Math.sin(e) * Math.sin(a) * rad];
      const t = [lo[0]! + r() * (hi[0]! - lo[0]!), lo[1]! + r() * (hi[1]! - lo[1]!), lo[2]! + r() * (hi[2]! - lo[2]!)];
      d = [t[0]! - o[0]!, t[1]! - o[1]!, t[2]! - o[2]!];
    } else if (MODE === 'shadow') {
      o = [lo[0]! + r() * (hi[0]! - lo[0]!), lo[1]! + r() * (hi[1]! - lo[1]!), lo[2]! + r() * (hi[2]! - lo[2]!)];
      d = [...sun];
    } else { // ao: cosine hemisphere around +Y
      const a = r() * Math.PI * 2, u = Math.sqrt(r());
      o = [lo[0]! + r() * (hi[0]! - lo[0]!), lo[1]! + r() * (hi[1]! - lo[1]!), lo[2]! + r() * (hi[2]! - lo[2]!)];
      d = [u * Math.cos(a), Math.sqrt(Math.max(0, 1 - u * u)), u * Math.sin(a)];
    }
    const len = Math.hypot(d[0]!, d[1]!, d[2]!) || 1;
    const o8 = i * 8;
    rays.set([o[0]!, o[1]!, o[2]!, 1e-4, d[0]! / len, d[1]! / len, d[2]! / len, 1e4], o8);
  }
  return rays;
}

function buffer(device: GPUDevice, data: ArrayBufferView, usage = GPUBufferUsage.STORAGE): GPUBuffer {
  const b = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: usage | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(b, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
  return b;
}

async function main(): Promise<void> {
  const gpu = await initGpu(document.getElementById('c') as HTMLCanvasElement);
  const d = gpu.device;
  say('fetching mtree…');
  const resp = await fetch('/si/Tree_Oak_STRAND.mtree');
  const bin = await resp.arrayBuffer();
  say(`mtree fetch: status=${resp.status} bytes=${bin.byteLength}`);
  const pack = readMtree(new Uint8Array(bin));
  say(`building accel (${pack.trees.reduce((n, t) => n + t.parts.length, 0)} parts)…`);
  const accel = buildAccel(pack, LIMIT ? { maxParts: LIMIT } : {});
  say(`accel: ${accel.stats.parts} parts, ${accel.stats.blasNodes} BLAS nodes, ${accel.stats.tlasNodes} TLAS nodes`);
  const rays = makeRays(accel);
  say(`tracing ${N} rays (${MODE})…`);

  const bRays = buffer(d, rays);
  const bRes = buffer(d, new Float32Array(N * 5), GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
  const bNodes = buffer(d, accel.nodes);
  const allBoxes = new Float32Array(accel.boxes.length + accel.tlasBoxes.length);
  allBoxes.set(accel.boxes, 0); allBoxes.set(accel.tlasBoxes, accel.boxes.length);
  const bBoxes = buffer(d, allBoxes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
  const bVerts = buffer(d, accel.verts), bIdx = buffer(d, accel.indices);
  const bInst = buffer(d, accel.instances, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
  const bMesh = buffer(d, accel.meshInfo, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
  const bTlNodes = buffer(d, accel.tlasNodes);
  const bOv = d.createBuffer({ size: 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  const bP = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  d.queue.writeBuffer(bP, 0, new Uint32Array([N, MODE === 'shadow' ? 1 : 0, Math.ceil(N / 64), accel.boxes.length / 8]));

  const module = d.createShaderModule({ code: traceSrc });
  const info = await module.getCompilationInfo();
  for (const m of info.messages) console.log('[P1 WGSL]', m.type, m.lineNum + ':' + m.linePos, m.message);
  if (info.messages.some((m) => m.type === 'error')) throw new Error('WGSL compile failed (see [P1 WGSL] logs)');
  d.pushErrorScope('validation');
  const pipe = await d.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  const perr = await d.popErrorScope();
  if (perr) throw new Error('pipeline: ' + perr.message);
  const bg = d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11
  ].map((b) => ({ binding: b, resource: { buffer: [bRays, bRes, bNodes, bBoxes, bVerts, bIdx, bInst, bMesh, bTlNodes, bP, bOv][b < 10 ? b : b === 10 ? 9 : 10]! } })) });

  const timer = gpu.hasTs ? new GpuTimer(d) : null;
  let gpuMs = 0;
  for (let it = 0; it < ITERS; it++) {
    const enc = d.createCommandEncoder();
    const cd: GPUComputePassDescriptor = {};
    if (timer && it === ITERS - 1) cd.timestampWrites = timer.slot('trace') as GPUComputePassTimestampWrites;
    const cp = enc.beginComputePass(cd);
    cp.setPipeline(pipe); cp.setBindGroup(0, bg);
    cp.dispatchWorkgroups(Math.ceil(N / 64)); cp.end();
    if (timer && it === ITERS - 1) timer.resolve(enc);
    d.queue.submit([enc.finish()]);
  }
  if (timer) { const ms = await timer.collect(); gpuMs = ms.trace || 0; }

  // read back results
  const pb = d.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const pe = d.createCommandEncoder(); pe.copyBufferToBuffer(bP, 0, pb, 0, 16); d.queue.submit([pe.finish()]);
  await pb.mapAsync(GPUMapMode.READ); const pvals = [...new Uint32Array(pb.getMappedRange().slice(0))]; pb.unmap();
  const dbg = d.createBuffer({ size: 16 * 4 + 36 * 4 + 8 * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const de = d.createCommandEncoder();
  de.copyBufferToBuffer(bMesh, 0, dbg, 0, 64); de.copyBufferToBuffer(bInst, 9111 * 144, dbg, 64, 144); de.copyBufferToBuffer(bBoxes, 121964 * 32, dbg, 64 + 144, 32);
  d.queue.submit([de.finish()]);
  await dbg.mapAsync(GPUMapMode.READ);
  const dbgRaw = new Uint32Array(dbg.getMappedRange().slice(0)); dbg.unmap();
  const meshDbg = [...dbgRaw.slice(0, 16)], instMetaDbg = [...dbgRaw.slice(16 + 32, 16 + 36)];
  const boxDbg = [...dbgRaw.slice(16 + 36, 16 + 36 + 8)];
  const ovb = d.createBuffer({ size: 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const oe = d.createCommandEncoder(); oe.copyBufferToBuffer(bOv, 0, ovb, 0, 8); d.queue.submit([oe.finish()]);
  await ovb.mapAsync(GPUMapMode.READ); const overflow = [...new Uint32Array(ovb.getMappedRange().slice(0))]; ovb.unmap();
  say('uniform p=' + JSON.stringify(pvals) + ' overflow(tlas,blas)=' + JSON.stringify(overflow));
  const rb = d.createBuffer({ size: N * 20, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const e = d.createCommandEncoder(); e.copyBufferToBuffer(bRes, 0, rb, 0, N * 20); d.queue.submit([e.finish()]);
  await rb.mapAsync(GPUMapMode.READ);
  const raw = new ArrayBuffer(N * 20); new Uint8Array(raw).set(new Uint8Array(rb.getMappedRange())); rb.unmap();
  const rt = new Float32Array(raw), ru = new Uint32Array(raw);
  let rangeBad = 0;
  for (let i = 0; i < N; i++) { const base = ru[i * 5 + 4]!; const k = ru[i * 5 + 3]!; const pr = ru[i * 5 + 2]!; if (k === 0 && base !== 0xffffffff && !(pr >= base && pr < base + 512)) rangeBad++; }

  say('running CPU f64 oracle…');
  let agree = 0, ties = 0, instBad = 0, primBad = 0, maxRel = 0, anyHit = 0, leakMiss = 0, leakN = 0;
  const samples: Record<string, unknown>[] = [];
  const cpuKinds = [0, 0, 0, 0], gpuKinds = [0, 0, 0, 0];
  const rawFirst: number[][] = [];
  for (let i = 0; i < Math.min(10, N); i++) rawFirst.push([rt[i * 5]!, ru[i * 5 + 1]!, ru[i * 5 + 2]!, ru[i * 5 + 3]!, ru[i * 5 + 4]!]);
  let written = 0;
  for (let i = 0; i < N; i++) if (!(rt[i * 5]! === 0 && ru[i * 5 + 1]! === 0 && ru[i * 5 + 2]! === 0 && ru[i * 5 + 3]! === 0)) written++;
  for (let i = 0; i < N; i++) {
    if ((i & 4095) === 0) await new Promise((done) => setTimeout(done, 0)); // keep the tab responsive
    const o = [rays[i * 8]!, rays[i * 8 + 1]!, rays[i * 8 + 2]!];
    const dir = [rays[i * 8 + 4]!, rays[i * 8 + 5]!, rays[i * 8 + 6]!];
    const cpu: Hit = traceOracle(accel, o, dir, rays[i * 8 + 7]!, MODE === 'shadow');
    const gt = rt[i * 5]!, gi = ru[i * 5 + 1]!, gp = ru[i * 5 + 2]!, gk = ru[i * 5 + 3]!, gdbg = ru[i * 5 + 4]!;
    if (cpu.inst !== 0xffffffff) anyHit++;
    if (cpu.kind >= 0 && cpu.kind < 4) cpuKinds[cpu.kind]!++;
    if (gk >= 0 && gk < 4) gpuKinds[gk]!++;
    if (cpu.inst === gi && cpu.prim === gp && cpu.kind === gk) agree++;
    else {
      // TIE = the GPU's candidate is ALSO hit in f64 and its t agrees with the CPU
      // winner to 1e-5 relative (a float tie / shared edge), not a traversal bug.
      const sink: Hit[] = [];
      if (gi !== 0xffffffff) traceOracle(accel, o, dir, rays[i * 8 + 7]!, false, sink);
      const tie = sink.some((h) => h.inst === gi && h.prim === gp && h.kind === gk &&
        Math.abs(h.t - gt) / Math.max(1e-6, Math.abs(cpu.t)) < 1e-5);
      if (tie) ties++;
      else {
        if (cpu.inst !== gi) instBad++; else if (cpu.prim !== gp) primBad++;
        if (samples.length < 8) samples.push({ i, o: [...o], d: [...dir], gpu: [gt, gi, gp, gk, gdbg], cpu: [cpu.t, cpu.inst, cpu.prim, cpu.kind] });
      }
    }
    if (cpu.t !== Infinity && isFinite(gt)) maxRel = Math.max(maxRel, Math.abs(gt - cpu.t) / Math.max(1e-6, Math.abs(cpu.t)));
    if (cpu.inst === 0xffffffff && gi !== 0xffffffff && gk === 3) leakMiss++;
    if (gk === 3) leakN++;
  }
  const rate = 100 * agree / N;
  Object.assign(result, { done: true, agree: +rate.toFixed(4),
    agreeExTies: +(100 * (agree + ties) / N).toFixed(4), ties,
    instBad, primBad, maxRelT: maxRel,
    anyHit, gpuMs, mrays: gpuMs > 0 ? +(N / 1000 / gpuMs).toFixed(2) : 0,
    N, mode: MODE, rangeBad, leakMiss, leakN, trees: pack.trees.length, parts: accel.stats.parts, samples, cpuKinds, gpuKinds, rawFirst, written, pvals, overflow, depths: accel.stats, meshDbg, instMetaDbg, boxDbg });
  say(`DONE agree=${rate.toFixed(4)}% maxRelT=${maxRel.toExponential(2)} gpuMs=${gpuMs.toFixed(3)} Mrays/s=${result.mrays}`);
}
main().catch((e: unknown) => { result.error = String((e as Error)?.stack || e).slice(0, 600); say('ERROR ' + String(e).slice(0, 300)); });
