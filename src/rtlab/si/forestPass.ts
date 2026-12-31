// forestPass.ts - R3: the whole F2a forest vis pass: cull, indexed-cube raster, and encode.
// Inputs are the baked forest boxes/indices and the shared atlas buffers; outputs are the id/t
// matte textures the compute composite reads plus two encode closures for the frame loop.
// Invariants: the draw is camera-relative (camera.wgsl pinhole), instances come from the GPU
// cull's compacted visible list, and the same impostor constants reach vertex AND fragment.

import { impostorRenderPipeline } from './siConfig';
import type { SunDrawResources } from './forestSunPass';

export interface ForestPassOptions {
  device: GPUDevice;
  rows: number[];
  boxes: Float32Array;
  makeBuffer: (data: ArrayBufferView, usage: GPUBufferUsageFlags) => GPUBuffer;
  inst: GPUBuffer; globals: GPUBuffer; sz: GPUBuffer; imps: GPUBuffer; plants: GPUBuffer;
  atlasAlbedo: GPUTexture; atlasND: GPUTexture; atlasVis: GPUTexture; sampler: GPUSampler;
  shader: string; cullShader: string; constants: Record<string, number>;
  cullMode: GPUCullMode; size: [number, number, number];
  /** per-tree mesh fade a (vec4f), read with the slot uniform for the mesh/impostor dither */
  treeFade: GPUBuffer;
  /** X8 I3: per-tree impostor keep (f32), the complement of the mesh's bayer keep */
  keepBuf: GPUBuffer;
}

export interface ForestPass {
  count: number;
  idTex: GPUTexture;
  tTex: GPUTexture;
  cullCameraBuffer: GPUBuffer;
  viewBuffer: GPUBuffer;
  /** vec4u: forest instance each lab-tree mesh slot stands in for (0xffffffff = none) */
  slotBuffer: GPUBuffer;
  keepBuf: GPUBuffer;
  cull: (enc: GPUCommandEncoder) => void;
  encode: (enc: GPUCommandEncoder) => void;
  /** Forest boxes, cube geometry and the cull pipeline; the sun pass culls its cascades itself. */
  sunDraw: SunDrawResources;
}

/** Shared 8-corner unit cube + 36 uint16 indices (R2 makeCubeGeom). */
const CORNERS = new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1]);
const INDICES = new Uint16Array([0,1,5, 0,5,4, 2,3,7, 2,7,6, 0,3,2, 0,2,1, 4,5,6, 4,6,7, 0,4,7, 0,7,3, 1,2,6, 1,6,5]);

export async function createForestPass(o: ForestPassOptions): Promise<ForestPass> {
  const { device: d, rows, boxes, makeBuffer: mk, constants } = o;
  const FN = rows.length;
  const size: [number, number, number] = FN ? o.size : [1, 1, 1];
  const tex = (format: GPUTextureFormat): GPUTexture => d.createTexture({ size, format,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT });
  const idTex = tex('r32uint'), tTex = tex('r32float');
  const depth = d.createTexture({ size, format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT });
  const indices = mk(Uint32Array.from(rows.length ? rows : [0]), GPUBufferUsage.STORAGE);
  const boxBuf = mk(boxes.length ? boxes : new Float32Array(8), GPUBufferUsage.STORAGE);
  const viewBuf = d.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const cornerBuf = mk(CORNERS, GPUBufferUsage.VERTEX);
  const ibuf = d.createBuffer({ size: Math.max(16, INDICES.byteLength), usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
  d.queue.writeBuffer(ibuf, 0, INDICES);
  const visibleBuf = d.createBuffer({ size: Math.max(4, FN * 4), usage: GPUBufferUsage.STORAGE });
  const argsBuf = d.createBuffer({ size: 20, usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const cullCameraBuffer = d.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  // MS2F: array<vec4u,4> = 16 u32 (64 B). K=1 reads only the first vec4.
  const slotBuffer = mk(new Uint32Array(16).fill(0xffffffff), GPUBufferUsage.UNIFORM);

  let cull: ForestPass['cull'] = () => {};
  let cullPipe: GPUComputePipeline | null = null;
  let encode: ForestPass['encode'] = () => {};
  if (FN > 0) {
    d.pushErrorScope('validation');
    const shader = d.createShaderModule({ code: o.shader });
    const info = await shader.getCompilationInfo();
    for (const m of info.messages) console.error('[F2 WGSL]', m.type, m.lineNum + ':' + m.linePos, m.message);
    if (info.messages.some((m) => m.type === 'error')) throw new Error('forest WGSL compile failed');
    const cmod = d.createShaderModule({ code: o.cullShader });
    cullPipe = await d.createComputePipelineAsync({ layout: 'auto', compute: { module: cmod, entryPoint: 'main' } });
    const cullBG = d.createBindGroup({ layout: cullPipe!.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: cullCameraBuffer } }, { binding: 1, resource: { buffer: boxBuf } },
      { binding: 2, resource: { buffer: visibleBuf } }, { binding: 3, resource: { buffer: argsBuf } }] });
    cull = (enc: GPUCommandEncoder): void => {
      d.queue.writeBuffer(argsBuf, 0, new Uint32Array([36, 0, 0, 0, 0]));
      const p = enc.beginComputePass(); p.setPipeline(cullPipe!); p.setBindGroup(0, cullBG);
      p.dispatchWorkgroups(Math.ceil(FN / 64)); p.end();
    };
    const pipe = await impostorRenderPipeline(d, {
      layout: 'auto',
      primitive: { topology: 'triangle-list', cullMode: o.cullMode },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    }, {
      vertex: { module: shader, entryPoint: 'vs',
        buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }] },
      fragment: { module: shader, entryPoint: 'fs', targets: [{ format: 'r32uint' }, { format: 'r32float' }] },
    }, constants);
    const bg = d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
      { binding: 6, resource: { buffer: o.inst } }, { binding: 9, resource: { buffer: o.globals } },
      { binding: 15, resource: o.atlasAlbedo.createView({ dimension: '2d-array' }) },
      { binding: 16, resource: o.atlasND.createView({ dimension: '2d-array' }) },
      { binding: 17, resource: o.atlasVis.createView({ dimension: '2d-array' }) },
      { binding: 18, resource: o.sampler }, { binding: 19, resource: { buffer: o.imps } },
      { binding: 20, resource: { buffer: o.plants } }, { binding: 11, resource: { buffer: o.sz } },
      { binding: 22, resource: { buffer: indices } }, { binding: 23, resource: { buffer: boxBuf } },
      { binding: 24, resource: { buffer: visibleBuf } },
      { binding: 26, resource: { buffer: slotBuffer } }, { binding: 27, resource: { buffer: o.treeFade } },
      { binding: 28, resource: { buffer: o.keepBuf } }] });
    d.popErrorScope().then((e) => console.error('[F2] pipeline validation', e ? e.message : 'clean'));
    encode = (enc: GPUCommandEncoder): void => {
      const rp = enc.beginRenderPass({ colorAttachments: [
        { view: idTex.createView(), loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 0 }, storeOp: 'store' },
        { view: tTex.createView(), loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 0 }, storeOp: 'store' }],
        depthStencilAttachment: { view: depth.createView(), depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 } });
      rp.setPipeline(pipe); rp.setBindGroup(0, bg);
      rp.setVertexBuffer(0, cornerBuf); rp.setIndexBuffer(ibuf, 'uint16');
      rp.drawIndexedIndirect(argsBuf, 0);
      rp.end();
    };
  }
  return { count: FN, idTex, tTex, cullCameraBuffer, viewBuffer: viewBuf, slotBuffer, keepBuf: o.keepBuf, cull, encode,
    sunDraw: { indices, boxes: boxBuf, corners: cornerBuf, ibuf, cullPipe, count: FN } };
}
