/* cloudShadowMap.ts - A5 ground cloud shadows from the visible Cloud Lab field.
 * Purpose: ping-pong 512^2 sun-transmittance shade map refreshed in row slices
 * (1 Hz-ish) with cross-fade, so ground shadows move with and match the visible
 * clouds instead of the old 2D cloud sheet (U.uCloudTex).
 * Inputs: CloudScreenResources (field/volume/detail textures and samplers),
 * CloudLabCommon/CloudLabTrace, world cloud origin m, sun direction, halfExtentKm.
 * Outputs: one 512x1024 StorageTexture (two stacked 512^2 rgba16float slots,
 * shade in r) + blend/slot uniforms for cloudShadowTsl. Stacking the ping-pong
 * slots in one texture keeps the fragment stage at <= 16 sampled textures.
 * Invariants: each slot covers the WHOLE map extent (the shader's uv is slot-local) around its own
 *   centre, taken from the eye when its first row is written;
 * only rows [rowStart, rowStart+ROWS_PER_FRAME) of the inactive slot are written;
 * when a full pass completes, active/inactive swap and fade blends 0->1 (inactive
 * -> active) over FADE_FRAMES, and no row is written until the fade ends, so the
 * slot still on screen is never overwritten and the refresh never pops.
 * How to change safely: keep ShadowMap uniform packing in lockstep with
 * webgpuShadowMap.wgsl and the TSL uv mapping in cloudShadowTsl.ts. */
import * as THREE from 'three';
import { StorageTexture } from 'three/webgpu';
import type { WebGPURenderer } from 'three/webgpu';
import { gpuTextureOf } from '../../rtHybrid/gpuTextureOf';
import commonSrc from '../../../shaders/cloudlab/webgpuCommon.wgsl?raw';
import volumeSrc from '../../../shaders/cloudlab/webgpuVolume.wgsl?raw';
import traceBindSrc from '../../../shaders/cloudlab/webgpuTraceBind.wgsl?raw';
import layerSrc from '../../../shaders/cloudlab/webgpuLayer.wgsl?raw';
import shadowSrc from '../../../shaders/cloudlab/webgpuShadowMap.wgsl?raw';
import type { CloudScreenResources } from '../screen/cloudScreenWebGpu';

const SHADER = `${commonSrc}\n${volumeSrc}\n${traceBindSrc}\n${layerSrc}\n${shadowSrc}`;
const SIZE = 512;
const SLOTS = 2;
const ROWS_PER_FRAME = 16;
const FADE_FRAMES = 24;
/** 39 m per texel. A wider map blurs every cloud shadow (60 km: 234 m texels, a faint smear);
 *  ground past it reads the map mirrored (cloudShadowTsl.ts). */
const HALF_EXTENT_KM = 10;
/** The map's middle moves in steps this long, so the far ground's shade stays put between steps. */
const CENTRE_STEP_M = 2000;

const C = GPUShaderStage.COMPUTE;
const tex3d = (b: number): GPUBindGroupLayoutEntry =>
  ({ binding: b, visibility: C, texture: { sampleType: 'float', viewDimension: '3d' } });
const smp = (b: number): GPUBindGroupLayoutEntry =>
  ({ binding: b, visibility: C, sampler: { type: 'filtering' } });
const uni = (b: number): GPUBindGroupLayoutEntry =>
  ({ binding: b, visibility: C, buffer: { type: 'uniform' } });
const store = (b: number): GPUBindGroupLayoutEntry =>
  ({ binding: b, visibility: C, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } });

export class CloudShadowMap {
  private readonly renderer: WebGPURenderer;
  private readonly device: GPUDevice;
  private readonly res: CloudScreenResources;
  private readonly uBuf: GPUBuffer;
  private readonly layout: GPUBindGroupLayout;
  private readonly pipe: GPUComputePipeline;
  private readonly tex: StorageTexture;
  private readonly gpu: GPUTexture;
  private bind: GPUBindGroup | null = null;
  private active = 0;
  private row = 0;
  private fade = 1;
  private readonly data = new Float32Array(16);
  /** World XZ of each slot's middle, m. */
  private readonly centre = [new THREE.Vector2(), new THREE.Vector2()] as const;

  constructor(renderer: WebGPURenderer, res: CloudScreenResources) {
    this.renderer = renderer;
    this.res = res;
    this.device = res.device;
    this.uBuf = res.device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.layout = res.device.createBindGroupLayout({
      entries: [uni(0), tex3d(1), smp(2), tex3d(5), smp(6), tex3d(7), smp(8),
        uni(10), tex3d(11), smp(12), uni(13), store(14)]
    });
    this.pipe = res.device.createComputePipeline({
      layout: res.device.createPipelineLayout({ bindGroupLayouts: [this.layout] }),
      compute: { module: res.device.createShaderModule({ code: SHADER }), entryPoint: 'main' }
    });
    const t = new StorageTexture(SIZE, SIZE * SLOTS);
    t.name = 'cloudLab.shadowMap';
    t.type = THREE.HalfFloatType;
    t.format = THREE.RGBAFormat;
    t.colorSpace = THREE.NoColorSpace;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.generateMipmaps = false;
    renderer.initTexture(t);
    this.tex = t;
    this.gpu = gpuTextureOf(renderer, t);
  }

  /** One texture (two 512^2 slots stacked) so fragment sampled-texture count
   * stays within the 16-per-stage limit. */
  texture(): THREE.Texture { return this.tex; }
  /** Cross-fade from inactive (index 1-active) to active. */
  blend(): number { return this.fade; }
  /** V offsets of the active and inactive slots (0 or 0.5). */
  slots(): [number, number] { return [this.active * 0.5, (1 - this.active) * 0.5]; }
  /** Middles of the active and inactive slots. */
  centres(): [THREE.Vector2, THREE.Vector2] { return [this.centre[this.active]!, this.centre[1 - this.active]!]; }
  halfExtentKm(): number { return HALF_EXTENT_KM; }

  /** Refresh ROWS_PER_FRAME rows into the inactive ping-pong texture. */
  update(worldOrigin: THREE.Vector3, sun: THREE.Vector3, extinction: number, eye: THREE.Vector3): void {
    // Finish the cross-fade first: the inactive slot is still on screen until then.
    if (this.fade < 1) { this.fade = Math.min(1, this.fade + 1 / FADE_FRAMES); return; }
    const inactive = 1 - this.active;
    if (!this.bind) {
      this.bind = this.device.createBindGroup({
        layout: this.layout,
        entries: [
          { binding: 0, resource: { buffer: this.res.commonBuf } },
          { binding: 1, resource: this.res.cellsTex.createView({ dimension: '3d' }) },
          { binding: 2, resource: this.res.cellsSamp },
          { binding: 5, resource: this.res.fieldTex.createView({ dimension: '3d' }) },
          { binding: 6, resource: this.res.mipSamp },
          { binding: 7, resource: this.res.lightTex.createView({ dimension: '3d' }) },
          { binding: 8, resource: this.res.mipSamp },
          { binding: 10, resource: { buffer: this.res.traceBuf } },
          { binding: 11, resource: this.res.detailTex.createView({ dimension: '3d' }) },
          { binding: 12, resource: this.res.detailSamp },
          { binding: 13, resource: { buffer: this.uBuf } },
          { binding: 14, resource: this.gpu.createView() },
        ]
      });
    }
    const mid = this.centre[inactive]!;
    if (this.row === 0) mid.set(Math.round(eye.x / CENTRE_STEP_M), Math.round(eye.z / CENTRE_STEP_M)).multiplyScalar(CENTRE_STEP_M);
    const rows = Math.min(ROWS_PER_FRAME, SIZE - this.row);
    this.data.set([worldOrigin.x, worldOrigin.y, worldOrigin.z, HALF_EXTENT_KM], 0);
    this.data.set([sun.x, sun.y, sun.z, extinction], 4);
    this.data.set([this.row, rows, SIZE, inactive * SIZE], 8);
    this.data.set([mid.x, mid.y, 0, 0], 12);
    this.device.queue.writeBuffer(this.uBuf, 0, this.data.buffer as ArrayBuffer);
    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipe);
    pass.setBindGroup(0, this.bind);
    pass.dispatchWorkgroups(SIZE / 8, Math.ceil(rows / 8));
    pass.end();
    this.device.queue.submit([enc.finish()]);
    this.row += rows;
    if (this.row >= SIZE) {
      this.row = 0;
      this.active = inactive;
      this.fade = 0;
    }
  }

  dispose(): void {
    this.uBuf.destroy();
    this.tex.dispose();
  }
}
