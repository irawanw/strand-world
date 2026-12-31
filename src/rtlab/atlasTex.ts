/* atlasTex.ts - load a pack atlas PNG into a GPUTexture for the R2 march, with a full mip
 * chain (box-filtered from the premultiplied level 0). Mips matter: without them the 320 px
 * cell aliases into a flickering card at distance. Decoding stays unchanged — box-filtering
 * premultiplied rgb/depth is exactly coverage-weighted (the divide by coverage happens in
 * solid()/cutoutColour at sample time).
 */
import type { RtGpu } from './gpu';
import mipgenSrc from './shaders/mipgen.wgsl?raw';
import atlasFixSrc from './shaders/atlasFix.wgsl?raw';

export interface AtlasTex { tex: GPUTexture; samp: GPUSampler; width: number; height: number }

const LEVELS = 5;

export async function loadAtlasTex(gpu: RtGpu, url: string): Promise<AtlasTex> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`atlas fetch ${url}: ${res.status}`);
  // No premultiply (would multiply depth by coverage) and no sRGB conversion on the ND map.
  const bmp = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const d = gpu.device;
  const tex = d.createTexture({
    size: [bmp.width, bmp.height], format: 'rgba8unorm', mipLevelCount: LEVELS,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.STORAGE_BINDING
  });
  // X5k: morphological CLOSING (dilate then erode) fills pinholes without fattening the
  // outline, plus nearest-opaque colour/depth padding so filtering never pulls in black.
  const mkFix = (u: GPUTextureUsageFlags): GPUTexture => d.createTexture({
    size: [bmp.width, bmp.height], format: 'rgba8unorm', usage: u
  });
  const raw = mkFix(GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT);
  const dil = mkFix(GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING);
  d.queue.copyExternalImageToTexture({ source: bmp }, { texture: raw }, [bmp.width, bmp.height]);
  const fx = d.createShaderModule({ code: atlasFixSrc });
  const fxP = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  d.queue.writeBuffer(fxP, 0, new Uint32Array([bmp.width, bmp.height, 0, 0]));
  {
    const ce = d.createCommandEncoder();
    // pass 1: dilate alpha into `dil`
    const pD = d.createComputePipeline({ layout: 'auto', compute: { module: fx, entryPoint: 'dilate' } });
    const bgD = d.createBindGroup({ layout: pD.getBindGroupLayout(0), entries: [
      { binding: 0, resource: raw.createView() }, { binding: 1, resource: dil.createView() },
      { binding: 3, resource: { buffer: fxP } } ]});
    // pass 2: close + pad into tex level 0
    const pC = d.createComputePipeline({ layout: 'auto', compute: { module: fx, entryPoint: 'closePad' } });
    const bgC = d.createBindGroup({ layout: pC.getBindGroupLayout(0), entries: [
      { binding: 0, resource: dil.createView() },
      { binding: 1, resource: tex.createView({ baseMipLevel: 0, mipLevelCount: 1 }) },
      { binding: 2, resource: raw.createView() }, { binding: 3, resource: { buffer: fxP } } ]});
    const cp = ce.beginComputePass();
    cp.setPipeline(pD); cp.setBindGroup(0, bgD);
    cp.dispatchWorkgroups(Math.ceil(bmp.width / 8), Math.ceil(bmp.height / 8));
    cp.setPipeline(pC); cp.setBindGroup(0, bgC);
    cp.dispatchWorkgroups(Math.ceil(bmp.width / 8), Math.ceil(bmp.height / 8)); cp.end();
    d.queue.submit([ce.finish()]);
  }
  // Generate levels 1..4: each reads the previous mip through a texture view and writes the next.
  const mod = d.createShaderModule({ code: mipgenSrc });
  const pipe = d.createComputePipeline({ layout: 'auto', compute: { module: mod, entryPoint: 'main' } });
  const enc = d.createCommandEncoder();
  for (let lvl = 1; lvl < LEVELS; lvl++) {
    const w = Math.max(1, bmp.width >> lvl), h = Math.max(1, bmp.height >> lvl);
    const p = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(p, 0, new Uint32Array([w, h, 0, 0]));
    const srcView = tex.createView({ baseMipLevel: lvl - 1, mipLevelCount: 1 });
    const dstView = tex.createView({ baseMipLevel: lvl, mipLevelCount: 1 });
    const bg = d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: srcView }, { binding: 1, resource: dstView }, { binding: 2, resource: { buffer: p } } ]});
    const cp = enc.beginComputePass();
    cp.setPipeline(pipe); cp.setBindGroup(0, bg);
    cp.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); cp.end();
  }
  d.queue.submit([enc.finish()]);
  const samp = d.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
  return { tex, samp, width: bmp.width, height: bmp.height };
}
