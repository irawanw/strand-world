import type { RtGpu } from './gpu';
/* r2Raster.ts - shared raster id0/id1 peels for the R2 demo pages.
 * The two peels write the front and second box ids into r32uint textures. Inputs: camera/box/
 * visible buffers, two depth textures. Both demo pages use the identical setup.
 */
import commonSrc from './shaders/common.wgsl?raw';
import rasterCommonSrc from './shaders/rasterCommon.wgsl?raw';
import peelSrc from './shaders/peel.wgsl?raw';

export interface RasterPeels {
  pipeId0: GPURenderPipeline; pipeId1: GPURenderPipeline;
  bgPeel: GPUBindGroup; bgId1: GPUBindGroup;
}

export function makeRasterPeels(
  device: GPUDevice, format: GPUTextureFormat,
  rcBuf: GPUBuffer, boxBuf: GPUBuffer, visBuf: GPUBuffer, depthA: GPUTexture
): RasterPeels {
  const rm = device.createShaderModule({ code: commonSrc + '\n' + rasterCommonSrc + '\n' + peelSrc });
  const vl: GPUVertexBufferLayout = { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] };
  const raster = (entry: string): GPURenderPipeline => device.createRenderPipeline({ layout: 'auto',
    vertex: { module: rm, entryPoint: 'vs', buffers: [vl] },
    fragment: { module: rm, entryPoint: entry, targets: [{ format: 'r32uint' }] },
    primitive: { topology: 'triangle-list', cullMode: 'back' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' } });
  const pipeId0 = raster('fsId0'), pipeId1 = raster('fsId1');
  const bgPeel = device.createBindGroup({ layout: pipeId0.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: rcBuf } }, { binding: 1, resource: { buffer: boxBuf } },
    { binding: 3, resource: { buffer: visBuf } } ]});
  const bgId1 = device.createBindGroup({ layout: pipeId1.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: rcBuf } }, { binding: 1, resource: { buffer: boxBuf } },
    { binding: 2, resource: depthA.createView() }, { binding: 3, resource: { buffer: visBuf } } ]});
  return { pipeId0, pipeId1, bgPeel, bgId1 };
}

export interface CubeGeom { vbuf: GPUBuffer; ibuf: GPUBuffer }

/** Shared 8-corner unit cube + 36-index triangle list (12 triangles per instanced box). */
export function makeCubeGeom(device: GPUDevice, write: (a: Float32Array | Uint32Array, extra?: GPUBufferUsageFlags) => GPUBuffer): CubeGeom {
  const corners = new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1]);
  const indices = new Uint16Array([0,1,5, 0,5,4, 2,3,7, 2,7,6, 0,3,2, 0,2,1, 4,5,6, 4,6,7, 0,4,7, 0,7,3, 1,2,6, 1,6,5]);
  const vbuf = write(corners, GPUBufferUsage.VERTEX);
  const ibuf = device.createBuffer({ size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(ibuf, 0, indices.buffer as ArrayBuffer);
  return { vbuf, ibuf };
}

import accSrc from './shaders/acc.wgsl?raw';

/** Shared N-frame accumulator (one f32 RGBA per pixel) used by both demo pages. */
export function makeAccumulator(device: GPUDevice, w: number, h: number, outTex: GPUTexture) {
  const mod = device.createShaderModule({ code: accSrc });
  const pipe = device.createComputePipeline({ layout: 'auto', compute: { module: mod, entryPoint: 'main' } });
  const pBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(pBuf, 0, new Uint32Array([w, h, 0, 0]));
  const accBuf = device.createBuffer({ size: w * h * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(accBuf, 0, new Float32Array(w * h * 4));
  const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: pBuf } }, { binding: 1, resource: outTex.createView() },
    { binding: 2, resource: { buffer: accBuf } } ]});
  return { pipe, bg, accBuf };
}

/** Shared flight controls for the playable demo pages. */
export type Pose = [number, number, number, number, number];
export function flightControls(initial: Pose): (dt: number) => Pose {
  const keys = new Set<string>();
  let drag = false;
  const p = { x: initial[0], y: initial[1], z: initial[2], yaw: initial[3], pitch: initial[4] };
  addEventListener('keydown', (e) => keys.add(e.key.toLowerCase()));
  addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  addEventListener('mousedown', () => { drag = true; });
  addEventListener('mouseup', () => { drag = false; });
  addEventListener('mousemove', (e) => {
    if (!drag) return;
    p.yaw -= e.movementX * 0.003;
    p.pitch = Math.max(-1.5, Math.min(1.5, p.pitch - e.movementY * 0.003));
  });
  return (dt) => {
    const down = (k: string): boolean => keys.has(k);
    const sp = 24 * (down('shift') ? 6 : 1) * dt;
    const cp = Math.cos(p.pitch), spch = Math.sin(p.pitch), cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    if (down('w')) { p.x -= sy * cp * sp; p.y += spch * sp; p.z -= cy * cp * sp; }
    if (down('s')) { p.x += sy * cp * sp; p.y -= spch * sp; p.z += cy * cp * sp; }
    if (down('a')) { p.x -= cy * sp; p.z += sy * sp; }
    if (down('d')) { p.x += cy * sp; p.z -= sy * sp; }
    if (down('e') || down(' ')) p.y += sp;
    if (down('q')) p.y -= sp;
    if (down('arrowleft')) p.yaw += 1.6 * dt;
    if (down('arrowright')) p.yaw -= 1.6 * dt;
    if (down('arrowup')) p.pitch = Math.min(1.5, p.pitch + 1.2 * dt);
    if (down('arrowdown')) p.pitch = Math.max(-1.5, p.pitch - 1.2 * dt);
    return [p.x, p.y, p.z, p.yaw, p.pitch];
  };
}

/** Present an f32 accumulation buffer on the WebGPU canvas. */
export function present(gpu: RtGpu, pipe: GPURenderPipeline, bg: GPUBindGroup): void {
  const enc = gpu.device.createCommandEncoder();
  const rp = enc.beginRenderPass({ colorAttachments: [{ view: gpu.ctx.getCurrentTexture().createView(),
    clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
  rp.setPipeline(pipe); rp.setBindGroup(0, bg); rp.draw(3); rp.end();
  gpu.device.queue.submit([enc.finish()]);
}
