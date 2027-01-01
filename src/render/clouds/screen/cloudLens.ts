/* cloudLens.ts - wets the camera's glass while the eye is inside a cloud.
 * Purpose: run webgpuLens.wgsl once a frame; the state stays on the GPU (no read-back, no wait).
 * Inputs: the cloud volumes and this frame's uniforms (the screen pass's own), the eye position.
 * Outputs: render/post/lensWater.ts LENS_STATE.
 * Invariants: one invocation a frame; a jump of more than JUMP_M in a frame is a journey and starts dry.
 * How to change safely: rates live in the shader. */
import type { WebGPURenderer } from 'three/webgpu';
import type * as THREE from 'three';
import { gpuTextureOf } from '../../rtHybrid/gpuTextureOf';
import { LENS_STATE } from '../../post/lensWater';
import type { CloudScreenResources } from './cloudScreenWebGpu';
import commonSrc from '../../../shaders/cloudlab/webgpuCommon.wgsl?raw';
import volumeSrc from '../../../shaders/cloudlab/webgpuVolume.wgsl?raw';
import traceBindSrc from '../../../shaders/cloudlab/webgpuTraceBind.wgsl?raw';
import skySrc from '../../../shaders/cloudlab/webgpuSky.wgsl?raw';
import layerSrc from '../../../shaders/cloudlab/webgpuLayer.wgsl?raw';
import lensSrc from '../../../shaders/cloudlab/webgpuLens.wgsl?raw';

const JUMP_M = 400;

export class CloudLens {
  private readonly pipe: GPUComputePipeline;
  private readonly bind: GPUBindGroup;
  private readonly timeBuf: GPUBuffer;
  private readonly stateBuf: GPUBuffer;
  private readonly last = { x: NaN, y: 0, z: 0, ms: 0 };

  constructor(renderer: WebGPURenderer, private readonly device: GPUDevice, res: CloudScreenResources, commonBuf: GPUBuffer, traceBuf: GPUBuffer) {
    const module = device.createShaderModule({ code: [commonSrc, volumeSrc, traceBindSrc, skySrc, layerSrc, lensSrc].join('\n') });
    this.pipe = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } });
    this.timeBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.stateBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE });
    renderer.initTexture(LENS_STATE);
    const cube = (t: GPUTexture): GPUTextureView => t.createView({ dimension: '3d' });
    this.bind = device.createBindGroup({ layout: this.pipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: commonBuf } },
      { binding: 1, resource: cube(res.cellsTex) },
      { binding: 2, resource: res.cellsSamp },
      { binding: 5, resource: cube(res.fieldTex) },
      { binding: 6, resource: res.mipSamp },
      { binding: 10, resource: { buffer: traceBuf } },
      { binding: 14, resource: cube(res.detailTex) },
      { binding: 15, resource: res.detailSamp },
      { binding: 19, resource: { buffer: this.stateBuf } },
      { binding: 20, resource: gpuTextureOf(renderer, LENS_STATE).createView() },
      { binding: 21, resource: { buffer: this.timeBuf } }
    ] });
  }

  run(enc: GPUCommandEncoder, eye: THREE.Vector3): void {
    const l = this.last, now = performance.now(), dt = (now - l.ms) / 1000;
    const far = Math.hypot(eye.x - l.x, eye.y - l.y, eye.z - l.z), jump = !(far < JUMP_M);
    this.device.queue.writeBuffer(this.timeBuf, 0, new Float32Array([dt, jump || dt <= 0 ? 0 : far / dt, jump ? 1 : 0, 0]));
    Object.assign(l, { x: eye.x, y: eye.y, z: eye.z, ms: now });
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipe);
    pass.setBindGroup(0, this.bind);
    pass.dispatchWorkgroups(1);
    pass.end();
  }

  dispose(): void { this.timeBuf.destroy(); this.stateBuf.destroy(); }
}
