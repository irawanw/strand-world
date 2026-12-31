/* bakeAtlases.ts - X8 step 2: run the EXISTING SI bake.wgsl on the game device and pack its
 * three f32 scratch buffers straight into the runtime's rgba8unorm 2D-array layers. No PNG, no
 * BC, no new bake method. Inputs: an SI .mtree pack (our forest oak, see forestMtree.ts), a
 * variant index, the bake/mip shader sources and the three atlas textures from createAtlases().
 * Outputs: the filled layers with mips built by the SAME buildMips() the PNG loader uses.
 * Invariants: one baked frame grid (12x448) fills one layer exactly; a smaller res fills the
 * lower-left corner and the rest gets the bake's empty texel so coverage is zero there.
 * How to change safely: keep BAKE and the packing in step with bakeCommon.ts / bakeMain.ts. */
import type { MtreePack } from './mtree';
import { buildAccel } from './accel';
import { ATLAS_PX, ATLAS_LAYERS, type AtlasTextures, buildMips } from './atlas';
import { BAKE, bakeResFor, boxWithTlas, mkBuffer } from './bakeCommon';
import { readCachedAtlas, writeCachedAtlas } from './atlasCache';

/** f32 scratch -> rgba8unorm layer. rgba8 is what the runtime samples, so this is the SAME
 *  encoding the atlas PNGs carried: clamp to [0,1], quantise to 8 bits on write. */
const PACK_WGSL = `
@group(0) @binding(0) var<storage, read> img: array<vec4f>; // 3 layers: albedo, ND, vis
@group(0) @binding(1) var aDst: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var nDst: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(3) var vDst: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(4) var<uniform> par: vec4u; // x = baked grid side, y = layer length
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let p = vec2i(gid.xy);
  if (gid.x >= par.x || gid.y >= par.x) {
    textureStore(aDst, p, vec4f(0.0, 0.0, 0.0, 1.0));
    textureStore(nDst, p, vec4f(0.0, 0.0, 0.0, 0.0));
    textureStore(vDst, p, vec4f(1.0, 0.5, 0.5, 0.5));
    return;
  }
  let i = gid.y * par.x + gid.x;
  textureStore(aDst, p, clamp(img[i], vec4f(0.0), vec4f(1.0)));
  // impostor.wgsl decodes ND.b as z = b*2-1 ("depth*0.5+0.5"). The bake stores the raw
  // hsum in [-1,1], so encode it here before the 8-bit write; empty texels (z=-1) stay 0.
  let nd = img[par.y + i];
  textureStore(nDst, p, clamp(vec4f(nd.x, nd.y, nd.z * 0.5 + 0.5, nd.w), vec4f(0.0), vec4f(1.0)));
  textureStore(vDst, p, clamp(img[2u * par.y + i], vec4f(0.0), vec4f(1.0)));
}`;

export interface BakeLayerOptions {
  device: GPUDevice;
  pack: MtreePack;
  variant: number;
  layer: number;
  bakeSrc: string;
  /** baked atlas textures (createAtlases) */
  atlases: AtlasTextures;
  leafScale?: number;
}

export interface BakeLayerResult { bakeMs: number; res: number; size: number; mb: number; cached: boolean }

export async function bakeAtlasLayer(o: BakeLayerOptions): Promise<BakeLayerResult> {
  const { device: d, pack, variant, layer, bakeSrc, atlases: at } = o;
  const tree = pack.trees[variant]!;
  const lo = tree.bmin, hi = tree.bmax;
  const height = hi[1]! - lo[1]!;
  const r = Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) * 0.5;
  const res = bakeResFor(r, height), size = BAKE.grid * res;
  if (size > ATLAS_PX) throw new Error(`bake grid ${size} exceeds atlas ${ATLAS_PX}`);
  const t0 = performance.now();
  const A = buildAccel(pack, { bakeTree: variant, leafScale: o.leafScale ?? 1 });
  const nbytes = size * size * 16;
  const imgBuf = d.createBuffer({ size: 3 * nbytes, usage: GPUBufferUsage.STORAGE });
  const bufs: Array<[number, GPUBuffer]> = [
    [0, imgBuf],
    [3, mkBuffer(d, A.nodes, GPUBufferUsage.STORAGE)],
    [4, mkBuffer(d, boxWithTlas(A), GPUBufferUsage.STORAGE)],
    [5, mkBuffer(d, A.verts, GPUBufferUsage.STORAGE)],
    [6, mkBuffer(d, A.indices, GPUBufferUsage.STORAGE)],
    [7, mkBuffer(d, A.normals, GPUBufferUsage.STORAGE)],
    [8, mkBuffer(d, A.instances, GPUBufferUsage.STORAGE)],
    [9, mkBuffer(d, A.meshInfo, GPUBufferUsage.STORAGE)],
    [10, mkBuffer(d, A.tlasNodes, GPUBufferUsage.STORAGE)]
  ];
  const pc = new ArrayBuffer(64), pf = new Float32Array(pc), pu = new Uint32Array(pc);
  pf.set([(lo[0]! + hi[0]!) * 0.5, (lo[1]! + hi[1]!) * 0.5, (lo[2]! + hi[2]!) * 0.5, r], 0);
  pu[4] = BAKE.grid; pu[5] = res; pu[6] = 0; pu[7] = BAKE.ss;
  pu[8] = BAKE.aoRays; pf[9] = BAKE.aoRange * Math.max(0.2, Math.min(1, r / 8));
  pu[10] = BAKE.visRays; pu[11] = pack.meshes.length - 1;
  pu[12] = A.boxes.length / 8;
  bufs.push([11, mkBuffer(d, new Uint8Array(pc), GPUBufferUsage.UNIFORM)]);
  const mod = d.createShaderModule({ code: bakeSrc });
  const ci = await mod.getCompilationInfo();
  for (const m of ci.messages) if (m.type === 'error') console.error('[BAKE WGSL]', m.lineNum, m.message);
  if (ci.messages.some((m) => m.type === 'error')) throw new Error('bake WGSL compile failed');
  const pipe = await d.createComputePipelineAsync({ layout: 'auto', compute: { module: mod, entryPoint: 'main' } });
  const bg = d.createBindGroup({ layout: pipe.getBindGroupLayout(0),
    entries: bufs.map(([i, b]) => ({ binding: i, resource: { buffer: b } })) });
  const e = d.createCommandEncoder(), cp = e.beginComputePass();
  cp.setPipeline(pipe); cp.setBindGroup(0, bg);
  cp.dispatchWorkgroups(Math.ceil(res / 8), Math.ceil(res / 8), BAKE.grid * BAKE.grid);
  cp.end(); d.queue.submit([e.finish()]);

  // Pack into one layer of each runtime texture; no readback, no PNG.
  const pm = d.createShaderModule({ code: PACK_WGSL });
  const pp = await d.createComputePipelineAsync({ layout: 'auto', compute: { module: pm, entryPoint: 'main' } });
  const v2d = (t: GPUTexture): GPUTextureView => t.createView({ dimension: '2d',
    baseArrayLayer: layer, arrayLayerCount: 1, mipLevelCount: 1 }); // storage views need ONE mip
  const layerN = res * res * BAKE.grid * BAKE.grid;
  const pb = mkBuffer(d, new Uint32Array([size, layerN, 0, 0]), GPUBufferUsage.UNIFORM);
  const pg = d.createBindGroup({ layout: pp.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: imgBuf } },
    { binding: 1, resource: v2d(at.albedo) }, { binding: 2, resource: v2d(at.nd) },
    { binding: 3, resource: v2d(at.vis) }, { binding: 4, resource: { buffer: pb } }] });
  const pe = d.createCommandEncoder(), pc2 = pe.beginComputePass();
  pc2.setPipeline(pp); pc2.setBindGroup(0, pg);
  pc2.dispatchWorkgroups(Math.ceil(ATLAS_PX / 8), Math.ceil(ATLAS_PX / 8)); pc2.end();
  d.queue.submit([pe.finish()]);
  await d.queue.onSubmittedWorkDone();
  for (const b of [imgBuf, pb, ...bufs.map((x) => x[1])]) b.destroy();
  const bakeMs = performance.now() - t0;
  console.log(`[BAKE] layer ${layer} variant ${variant}: res ${res}, grid ${size}, ${bakeMs.toFixed(0)} ms`);
  return { bakeMs, res, size, mb: size * size * 4 / 1e6, cached: false };
}

async function readLayer(d: GPUDevice, t: GPUTexture): Promise<ArrayBuffer> {
  const buf = d.createBuffer({ size: ATLAS_PX * ATLAS_PX * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const e = d.createCommandEncoder();
  e.copyTextureToBuffer({ texture: t, origin: { x: 0, y: 0, z: 0 } },
    { buffer: buf, bytesPerRow: ATLAS_PX * 4 }, [ATLAS_PX, ATLAS_PX]);
  d.queue.submit([e.finish()]);
  await buf.mapAsync(GPUMapMode.READ);
  const copy = buf.getMappedRange().slice(0); buf.unmap(); buf.destroy();
  return copy;
}

/** Bake one variant into layer 0 and mirror it to the other SI slots. The forest lab uses
 *  ONE tree shape; four identical layers keep packImpRecords' 4-slot contract unchanged.
 *  The offline-quality bake costs ~127 s on the 3060, so the packed layer is cached in IDB:
 *  a warm boot only uploads 115 MB and rebuilds the mips. */
export async function bakeForestAtlases(o: Omit<BakeLayerOptions, 'layer'> & { mipSrc: string }):
  Promise<BakeLayerResult & { mipMs: number }> {
  const { device: d, atlases: at, mipSrc } = o;
  const cached = await readCachedAtlas();
  let r: BakeLayerResult;
  if (cached) {
    r = { bakeMs: 0, res: BAKE.maxRes, size: ATLAS_PX, mb: ATLAS_PX * ATLAS_PX * 4 / 1e6, cached: true };
    const t0 = performance.now();
    for (const [t, bytes] of [[at.albedo, cached.albedo], [at.nd, cached.nd], [at.vis, cached.vis]] as const)
      d.queue.writeTexture({ texture: t, origin: { x: 0, y: 0, z: 0 } }, bytes,
        { bytesPerRow: ATLAS_PX * 4 }, [ATLAS_PX, ATLAS_PX]);
    r.bakeMs = performance.now() - t0;
    console.log('[SI] atlas cache hit, upload ms', Math.round(r.bakeMs));
  } else {
    r = await bakeAtlasLayer({ ...o, layer: 0 });
    const t0 = performance.now();
    const [albedo, nd, vis] = await Promise.all([
      readLayer(d, at.albedo), readLayer(d, at.nd), readLayer(d, at.vis)]);
    void writeCachedAtlas({ albedo, nd, vis }, r.bakeMs);
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('exportatlas') === '1')
      await (await import('./atlasExport')).publishAtlasPngs({ albedo, nd, vis });
    console.log('[SI] atlas cache store ms', Math.round(performance.now() - t0));
  }
  const e = d.createCommandEncoder();
  for (let layer = 1; layer < ATLAS_LAYERS; layer++) for (const t of [at.albedo, at.nd, at.vis])
    e.copyTextureToTexture({ texture: t, mipLevel: 0, origin: { x: 0, y: 0, z: 0 } },
      { texture: t, mipLevel: 0, origin: { x: 0, y: 0, z: layer } }, [ATLAS_PX, ATLAS_PX]);
  d.queue.submit([e.finish()]);
  const t0 = performance.now();
  await buildMips(d, mipSrc, at);
  return { ...r, mipMs: performance.now() - t0 };
}
