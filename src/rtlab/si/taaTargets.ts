// taaTargets.ts - M4: TAA pipelines, history ping-pong targets and resolve/CAS config. Built once
// when taa=1; all resources are returned as one object so no caller has to know each binding.

export interface TaaOptions {
  device: GPUDevice;
  renderW: number; renderH: number; width: number; height: number;
  shaders: { taa: string; resolve: string; sharpen: string };
  curTexView: GPUTextureView;
  globalsBuf: GPUBuffer;
  exposure: number; sharpness: number; debug: number;
}

export interface TaaTargets {
  pipeTaa: GPUComputePipeline; pipeResolve: GPUComputePipeline; pipeSharpen: GPUComputePipeline;
  hist: GPUTexture[]; bgTaa: GPUBindGroup[]; bTaaCfg: GPUBuffer;
  dispTex: GPUTexture; finalTex: GPUTexture; bResolveCfg: GPUBuffer; bSharpenCfg: GPUBuffer;
}

export async function buildTaa(o: TaaOptions): Promise<TaaTargets> {
  const d = o.device;
  const cp = async (code: string): Promise<GPUComputePipeline> => {
    const m = d.createShaderModule({ code });
    const info = await m.getCompilationInfo();
    for (const msg of info.messages) console.log('[P5 WGSL]', msg.type, msg.lineNum + ':' + msg.linePos, msg.message);
    if (info.messages.some((msg) => msg.type === 'error')) throw new Error('P5 WGSL failed');
    return d.createComputePipelineAsync({ layout: 'auto', compute: { module: m, entryPoint: 'main' } });
  };
  const pipeTaa = await cp(o.shaders.taa);
  const pipeResolve = await cp(o.shaders.resolve);
  const pipeSharpen = await cp(o.shaders.sharpen);
  const tex = (w: number, h: number): GPUTexture => d.createTexture({ size: [w, h],
    format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const hist = [tex(o.renderW, o.renderH), tex(o.renderW, o.renderH)];
  const bTaaCfg = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bgTaa: GPUBindGroup[] = [];
  for (let k = 0; k < 2; k++) bgTaa.push(d.createBindGroup({ layout: pipeTaa.getBindGroupLayout(0), entries: [
    { binding: 0, resource: o.curTexView }, { binding: 1, resource: hist[k]!.createView() },
    { binding: 2, resource: hist[1 - k]!.createView() }, { binding: 3, resource: { buffer: o.globalsBuf } },
    { binding: 4, resource: { buffer: bTaaCfg } }] }));
  const dispTex = d.createTexture({ size: [o.width, o.height], format: 'rgba8unorm',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const finalTex = d.createTexture({ size: [o.width, o.height], format: 'rgba8unorm',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING });
  const bResolveCfg = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  d.queue.writeBuffer(bResolveCfg, 0, new Float32Array([o.renderW / o.width, 1, o.exposure, o.debug === 0 ? 1 : 0]));
  const bSharpenCfg = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  d.queue.writeBuffer(bSharpenCfg, 0, new Float32Array([o.debug === 0 ? o.sharpness : 0, 0, 0, 0]));
  return { pipeTaa, pipeResolve, pipeSharpen, hist, bgTaa, bTaaCfg, dispTex, finalTex, bResolveCfg, bSharpenCfg };
}
