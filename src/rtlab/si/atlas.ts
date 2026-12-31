// atlas.ts - R3j: the three rgba8unorm 2D-array layers the SI impostor samples, plus their
// coverage-weighted mip chains (SI mip.comp). One concept: everything shared by the PNG loader
// (the reference demo) and the X8 bake-at-boot path. Fetch retries are bounded; a missing file
// is skipped. The bake path writes a layer directly, then calls the SAME buildMips().

export interface AtlasTextures { albedo: GPUTexture; nd: GPUTexture; vis: GPUTexture }

export const ATLAS_PX = 5376; // GRID(12) * res(448) - one baked SI frame grid
export const ATLAS_LAYERS = 4;
export const ATLAS_MIPS = 5;

export function createAtlases(d: GPUDevice): AtlasTextures {
  const mk = (): GPUTexture => d.createTexture({ size: [ATLAS_PX, ATLAS_PX, ATLAS_LAYERS],
    format: 'rgba8unorm', mipLevelCount: ATLAS_MIPS,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING |
      GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT });
  return { albedo: mk(), nd: mk(), vis: mk() };
}

/** Coverage-weighted mip chain, SI mip.comp. Shared verbatim by loadAtlases() and the
 *  bake path: a difference here would make a baked impostor disagree with the reference. */
export async function buildMips(d: GPUDevice, mipSrc: string, at: AtlasTextures): Promise<void> {
  const tPipe0 = performance.now(); // FW0: mip shader module + pipeline compile
  const mm = d.createShaderModule({ code: mipSrc });
  const info = await mm.getCompilationInfo();
  for (const m of info.messages) console.log('[MIP WGSL]', m.type, m.lineNum + ':' + m.linePos, m.message);
  if (info.messages.some((m) => m.type === 'error')) throw new Error('mip WGSL failed');
  const pipe = await d.createComputePipelineAsync({ layout: 'auto', compute: { module: mm, entryPoint: 'main' } });
  console.error('[SI] atlas mip pipeline ms', Math.round(performance.now() - tPipe0));
  const cfg = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const scratch = (w: number, h: number): GPUTexture => d.createTexture({ size: [w, h, 1], format: 'rgba8unorm',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC });
  for (let lv = 1; lv < ATLAS_MIPS; lv++) {
    const dw = ATLAS_PX >> lv, dh = ATLAS_PX >> lv;
    for (let layer = 0; layer < ATLAS_LAYERS; layer++) {
      d.queue.writeBuffer(cfg, 0, new Uint32Array([lv - 1, dw, dh, layer]).buffer as ArrayBuffer);
      const sA = scratch(dw, dh), sB = scratch(dw, dh), sC = scratch(dw, dh);
      const src = (t: GPUTexture): GPUTextureView => t.createView({ dimension: '2d-array' });
      const dst = (t: GPUTexture): GPUTextureView => t.createView({ dimension: '2d' });
      const bg = d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
        { binding: 0, resource: src(at.albedo) }, { binding: 1, resource: src(at.nd) },
        { binding: 2, resource: src(at.vis) }, { binding: 3, resource: dst(sA) },
        { binding: 4, resource: dst(sB) }, { binding: 5, resource: dst(sC) },
        { binding: 6, resource: { buffer: cfg } }] });
      const e = d.createCommandEncoder(), cp = e.beginComputePass();
      cp.setPipeline(pipe); cp.setBindGroup(0, bg);
      cp.dispatchWorkgroups(Math.ceil(dw / 8), Math.ceil(dh / 8)); cp.end();
      for (const [s, t] of [[sA, at.albedo], [sB, at.nd], [sC, at.vis]] as const) {
        e.copyTextureToTexture({ texture: s }, { texture: t, mipLevel: lv, origin: { x: 0, y: 0, z: layer } }, [dw, dh]);
      }
      d.queue.submit([e.finish()]);
      for (const t of [sA, sB, sC]) t.destroy();
    }
  }
  cfg.destroy();
  await d.queue.onSubmittedWorkDone();
}

export async function loadAtlases(d: GPUDevice, mipSrc: string, dir: string, sharedLayers = false): Promise<AtlasTextures> {
  const at = createAtlases(d);
  const tFetch0 = performance.now(); // FW0: fetch+decode+upload of the atlas PNGs
  // X8 ADDENDUM 8: the forest lab has ONE baked tree shape, so all four SI slots point at the
  // same layer. Fetch v0 once and replicate on the GPU instead of decoding 12 large PNGs.
  const layers = sharedLayers ? [0] : Array.from({ length: ATLAS_LAYERS }, (_, i) => i);
  for (const [name, target] of [['albedo', at.albedo], ['nd', at.nd], ['vis', at.vis]] as const) {
    for (const v of layers) {
      const url = `/${dir}/atlas_v${v}_${name}.png`;
      let resp: Response | null = null;
      for (let attempt = 0; attempt < 3 && !resp; attempt++) {
        try { const r = await fetch(url); if (r.ok) resp = r; else break; }
        catch { console.log('[SI] atlas retry', url, attempt); }
      }
      if (!resp) continue;
      let bmp: ImageBitmap;
      try { const ab = await resp.arrayBuffer(); bmp = await createImageBitmap(new Blob([ab], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }
      catch (e) { console.log('[SI] atlas decode failed', url, String(e)); throw e; }
      d.queue.copyExternalImageToTexture({ source: bmp },
        { texture: target, origin: { x: 0, y: 0, z: v } }, [ATLAS_PX, ATLAS_PX]);
      bmp.close();
    }
  }
  // X8 I2: error channel so the 3060 shot harness (console capture) reports the cold-load gate.
  console.error('[SI] atlas fetch+decode ms', Math.round(performance.now() - tFetch0));
  if (sharedLayers) {
    const e = d.createCommandEncoder();
    for (let v = 1; v < ATLAS_LAYERS; v++) for (const t of [at.albedo, at.nd, at.vis])
      e.copyTextureToTexture({ texture: t, mipLevel: 0, origin: { x: 0, y: 0, z: 0 } },
        { texture: t, mipLevel: 0, origin: { x: 0, y: 0, z: v } }, [ATLAS_PX, ATLAS_PX]);
    d.queue.submit([e.finish()]);
  }
  await buildMips(d, mipSrc, at);
  return at;
}
