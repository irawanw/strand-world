/* bakeMain.ts - P3: run our bake.wgsl for one variant, read back the scratch albedo atlas and
 * report comparison metrics + a downsampled PNG. URL: ?variant=N. SI flags: grid 12, ss 3,
 * imp-res 448, imp-texel 0.055, ao 6 rays (range 1.5·clamp(r/8,0.2,1)), vis 12 rays. */
import { initGpu } from '../gpu';
import src from '../shaders/si/bake.wgsl?raw';
import mipSrc from '../shaders/si/mip.wgsl?raw';
import bcSrc from '../shaders/si/bcenc.wgsl?raw';
import { readMtree } from './mtree';
import { buildAccel } from './accel';
import { BAKE, bakeResFor, boxWithTlas, mkBuffer as mk } from './bakeCommon';

const q = new URLSearchParams(location.search);
const variant = Number(q.get('variant') || 0);
const dump = q.get('dump') || '';
const { grid: GRID, ss: SS, aoRays: AO_RAYS, visRays: VIS_RAYS, aoRange: AO_RANGE } = BAKE;
const result: Record<string, unknown> = { done: false };
(window as unknown as Record<string, unknown>).__BAKE = result;
const say = (s: string): void => { const e = document.getElementById('out'); if (e) e.textContent = s; console.log('[BAKE]', s); };


async function main(): Promise<void> {
  const gpu = await initGpu(document.getElementById('c') as HTMLCanvasElement);
  const d = gpu.device;
  say('loading mtree…');
  const pack = readMtree(new Uint8Array(await (await fetch('/si/Tree_Oak_STRAND.mtree')).arrayBuffer()));
  const tree = pack.trees[variant]!;
  const lo = tree.bmin, hi = tree.bmax;
  const height = hi[1]! - lo[1]!;
  const r = Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) * 0.5;
  const res = bakeResFor(r, height);
  const size = GRID * res;
  say(`baking variant ${variant}: res ${res}, atlas ${size}^2, ${(size * size * 4 / 1e6).toFixed(1)} MB`);
  const t0 = performance.now();
  const A = buildAccel(pack, { bakeTree: variant, leafScale: Number(q.get('leafscale') || 1) });
  const nbytes = size * size * 16;
  // One storage buffer, three layers (WebGPU compute caps 10 storage buffers; accel uses 8).
  const bImg = d.createBuffer({ size: 3 * nbytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const bufs: Array<[number, GPUBuffer]> = [
    [0, bImg],
    [3, mk(d, A.nodes, GPUBufferUsage.STORAGE)], [4, mk(d, boxWithTlas(A), GPUBufferUsage.STORAGE)],
    [5, mk(d, A.verts, GPUBufferUsage.STORAGE)], [6, mk(d, A.indices, GPUBufferUsage.STORAGE)],
    [7, mk(d, A.normals, GPUBufferUsage.STORAGE)], [8, mk(d, A.instances, GPUBufferUsage.STORAGE)],
    [9, mk(d, A.meshInfo, GPUBufferUsage.STORAGE)], [10, mk(d, A.tlasNodes, GPUBufferUsage.STORAGE)],
  ];
  const pc = new ArrayBuffer(64); const pcf = new Float32Array(pc), pcu = new Uint32Array(pc);
  const c = [(lo[0]! + hi[0]!) * 0.5, (lo[1]! + hi[1]!) * 0.5, (lo[2]! + hi[2]!) * 0.5];
  pcf.set([...c, r], 0);
  pcu[4] = GRID; pcu[5] = res; pcu[6] = 0; pcu[7] = SS;
  pcu[8] = AO_RAYS; pcf[9] = AO_RANGE * Math.max(0.2, Math.min(1, r / 8));
  pcu[10] = VIS_RAYS; pcu[11] = pack.meshes.length - 1; // p0 = leaf mesh index
  pcu[12] = A.boxes.length / 8; // p1 = TLAS box base (byte 48)
  const bPc = mk(d, new Uint8Array(pc), GPUBufferUsage.UNIFORM);
  bufs.push([11, bPc]);
  const module = d.createShaderModule({ code: src });
  const info = await module.getCompilationInfo();
  for (const m of info.messages) console.log('[BAKE WGSL]', m.type, m.lineNum + ':' + m.linePos, m.message);
  if (info.messages.some((m) => m.type === 'error')) throw new Error('bake WGSL compile failed');
  // P3 also ports mip.comp and bcenc.comp; validate their WGSL here so a syntax error cannot
  // hide until P4 wires the compressed atlas pipeline.
  for (const [name, code] of [['mip', mipSrc], ['bcenc', bcSrc]] as const) {
    const mi = await d.createShaderModule({ code }).getCompilationInfo();
    for (const m of mi.messages) console.log(`[${name} WGSL]`, m.type, m.lineNum + ':' + m.linePos, m.message);
    if (mi.messages.some((m) => m.type === 'error')) throw new Error(`${name} WGSL compile failed`);
  }
  const pipe = await d.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  const bg = d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: bufs.map(([i, b]) => ({ binding: i, resource: { buffer: b } })) });
  for (let row = 0; row < GRID; row++) {
    d.queue.writeBuffer(bPc, 24, new Uint32Array([row * GRID]).buffer as ArrayBuffer);
    const enc = d.createCommandEncoder(), cp = enc.beginComputePass();
    cp.setPipeline(pipe); cp.setBindGroup(0, bg);
    cp.dispatchWorkgroups(Math.ceil(res / 8), Math.ceil(res / 8), GRID);
    cp.end(); d.queue.submit([enc.finish()]);
  }
  await d.queue.onSubmittedWorkDone();
  const bakeMs = performance.now() - t0;
  say(`bake done in ${(bakeMs / 1000).toFixed(2)}s; reading back…`);
  const rb = d.createBuffer({ size: nbytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const e = d.createCommandEncoder(); e.copyBufferToBuffer(bImg, 0, rb, 0, nbytes); d.queue.submit([e.finish()]);
  await rb.mapAsync(GPUMapMode.READ);
  const f = new Float32Array(rb.getMappedRange().slice(0)); rb.unmap();
  if (dump) {
    const off = dump === 'albedo' ? 0 : dump === 'vis' ? 2 * nbytes : nbytes;
    const dr = d.createBuffer({ size: nbytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const de = d.createCommandEncoder(); de.copyBufferToBuffer(bImg, off, dr, 0, nbytes); d.queue.submit([de.finish()]);
    await dr.mapAsync(GPUMapMode.READ);
    const bytes = new Uint8Array(dr.getMappedRange().slice(0)); dr.unmap();
    (window as unknown as Record<string, unknown>).__BAKE_CHUNK = (i: number): string => {
      const lo = i * 1048576, hi = Math.min(bytes.length, lo + 1048576);
      let t = ''; for (let k = lo; k < hi; k += 8192) t += String.fromCharCode(...bytes.subarray(k, Math.min(hi, k + 8192)));
      return btoa(t);
    };
    Object.assign(result, { done: true, dumpBytes: bytes.length });
    say('DUMP_DONE ' + dump); return;
  }
  // SI dump_scratch multiplies rgb by 2.2 and clamps; compute that display image.
  const DS = 8, dsSize = size / DS;
  const ds = new Uint8Array(dsSize * dsSize * 4);
  let cov = 0;
  for (let y = 0; y < dsSize; y++) for (let x = 0; x < dsSize; x++) {
    const acc = [0, 0, 0];
    for (let j = 0; j < DS; j++) for (let i = 0; i < DS; i++) {
      const s = ((y * DS + j) * size + x * DS + i) * 4;
      for (let k = 0; k < 3; k++) acc[k]! = acc[k]! + Math.min(255, f[s + k]! * 2.2 * 255);
      if (f[s + 3]! > 0.001) cov++;
    }
    const o = (y * dsSize + x) * 4;
    for (let k = 0; k < 3; k++) ds[o + k] = Math.round(acc[k]! / (DS * DS));
    ds[o + 3] = 255;
  }
  let str = ''; for (let i = 0; i < ds.length; i += 8192) str += String.fromCharCode(...ds.subarray(i, i + 8192));
  // Full-res per-cell gate: compare every 448x448 frame with SI's --dump-atlas cell.
  const refResp = await fetch('/si/ref_atlas.png');
  const cellStats: Array<{ i: number; iou: number; diff: number }> = [];
  const cellImgs: Record<number, { port: string; si: string }> = {};
  if (refResp.ok) {
    const blob = await refResp.blob();
    const bmp = await createImageBitmap(blob);
    const cv = document.createElement('canvas'); cv.width = size; cv.height = size;
    const cx = cv.getContext('2d')!; cx.drawImage(bmp, 0, 0);
    const ref = cx.getImageData(0, 0, size, size).data;
    const want = new Set([0, 6, 66, 143]);
    for (let cell = 0; cell < GRID * GRID; cell++) {
      const x0 = (cell % GRID) * res, y0 = Math.floor(cell / GRID) * res;
      let inter = 0, uni = 0, dsum = 0, dn = 0;
      for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
        const po = ((y0 + y) * size + x0 + x) * 4;
        const si = po; // same layout in the reference PNG
        const pm = (f[po]! + f[po + 1]! + f[po + 2]!) > 0.02 / 2.2;
        const sm = (ref[si]! + ref[si + 1]! + ref[si + 2]!) > 8;
        if (pm || sm) {
          uni++;
          if (pm && sm) {
            inter++;
            for (let k = 0; k < 3; k++) {
              const pv = Math.min(255, Math.round(f[po + k]! * 2.2 * 255));
              dsum += Math.abs(pv - ref[si + k]!); dn++;
            }
          }
        }
      }
      cellStats.push({ i: cell, iou: inter / Math.max(1, uni), diff: dsum / Math.max(1, dn) });
      if (want.has(cell)) {
        const portBytes = new Uint8Array(res * res * 4), siBytes = new Uint8Array(res * res * 4);
        for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
          const po = ((y0 + y) * size + x0 + x) * 4, o = (y * res + x) * 4;
          for (let k = 0; k < 3; k++) {
            portBytes[o + k] = Math.min(255, Math.round(f[po + k]! * 2.2 * 255));
            siBytes[o + k] = ref[po + k]!;
          }
          portBytes[o + 3] = 255; siBytes[o + 3] = 255;
        }
        const enc = (b: Uint8Array): string => { let t = ''; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(t); };
        cellImgs[cell] = { port: enc(portBytes), si: enc(siBytes) };
      }
    }
  }
  Object.assign(result, { done: true, variant, res, size, dsSize, bakeMs, mb: size * size * 4 / 1e6,
    cov: cov / (size * size), albedo: btoa(str), cellStats, cellImgs });
  say('DONE');
}

main().catch((e: unknown) => { result.error = String((e as Error)?.stack || e).slice(0, 600); say('ERROR ' + String(e).slice(0, 200)); });
