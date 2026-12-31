// sunShadow.ts - R3: the baked per-tree hero sun-shadow map (MS1). One depth-array layer per
// tree, all sharing the old union viewProj so hero sampling is bit-identical to the accepted
// plates. Inputs are the hero part boxes / draw lists and the shared instance buffers; output is
// a depth texture, its VP uniform and an encode closure. Invariant: rendered once at load unless
// ?shadowEvery=1; nothing here reads the forest (that is F2b, paused on its own branch).

export interface SunShadowOptions {
  device: GPUDevice;
  resolution: number;
  treeCount: number;
  heroBoxes: Float32Array;
  sun: number[];
  viewProj: Float32Array;
  verts: GPUBuffer;
  instances: GPUBuffer;
  list: Uint32Array;
  draws: Array<Array<[number, number, number, number]>>;
}

export interface SunShadow {
  texture: GPUTexture;
  vpBuffer: GPUBuffer;
  slotBuffer: GPUBuffer;
  encode: (enc: GPUCommandEncoder, tw?: GPURenderPassTimestampWrites) => void;
}

export function createSunShadow(o: SunShadowOptions): SunShadow {
  const d = o.device;
  const tex = d.createTexture({ size: [o.resolution, o.resolution, o.treeCount], format: 'depth32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  // Two extra matrix slots hold the per-frame forest sun cascades (see forestSunPass.ts).
  const vpBuffer = d.createBuffer({ size: 64 * (o.treeCount + 2), usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const vp = new Float32Array(16 * o.treeCount);
  for (let i = 0; i < o.treeCount; i++) vp.set(o.viewProj, i * 16);
  d.queue.writeBuffer(vpBuffer, 0, vp);
  // Depth-only: a fragment stage with targets:[] is invalid in WebGPU.
  const mod = d.createShaderModule({ code: `
struct Inst { wto: mat4x4f, otw: mat4x4f, mi: vec4u };
@group(0) @binding(0) var<storage,read> otris: array<vec4f>;
@group(0) @binding(1) var<storage,read> instances: array<Inst>;
@group(0) @binding(2) var<storage,read> list: array<u32>;
@group(0) @binding(3) var<uniform> vps: array<mat4x4f, 4>;
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f {
  let inst = instances[list[ii]];
  let p = (inst.otw * vec4f(otris[vi].xyz, 1.0)).xyz;
  return vps[min(inst.mi.z, 3u)] * vec4f(p, 1.0);
}` });
  const pipe = d.createRenderPipeline({ layout: 'auto', vertex: { module: mod, entryPoint: 'vs' },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' } });
  const slotBuffer = d.createBuffer({ size: Math.max(64, o.list.byteLength),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  d.queue.writeBuffer(slotBuffer, 0, o.list);
  const bg = d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: o.verts } }, { binding: 1, resource: { buffer: o.instances } },
    { binding: 2, resource: { buffer: slotBuffer } }, { binding: 3, resource: { buffer: vpBuffer } }] });
  const encode = (enc: GPUCommandEncoder, tw?: GPURenderPassTimestampWrites): void => {
    for (let ti = 0; ti < o.treeCount; ti++) {
      const rp = enc.beginRenderPass({ colorAttachments: [],
        depthStencilAttachment: { view: tex.createView({ dimension: '2d', baseArrayLayer: ti, arrayLayerCount: 1 }),
          depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 },
        ...(tw && ti === 0 ? { timestampWrites: tw } : {}) });
      rp.setPipeline(pipe); rp.setBindGroup(0, bg);
      for (const [vc, ic, fv, fi] of (o.draws[ti] ?? [])) rp.draw(vc, ic, fv, fi);
      rp.end();
    }
  };
  return { texture: tex, vpBuffer, slotBuffer, encode };
}
