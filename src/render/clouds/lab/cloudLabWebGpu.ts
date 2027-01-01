/* cloudLabWebGpu.ts - raw WebGPU compute backend for the Cloud Lab sky cloud.
 * Purpose: run the three Cloud Lab volume passes as WGSL compute kernels on
 * three's WebGPU device: density-field bake -> box mip chain, light-volume bake
 * -> box mip chain, and the equirect sky trace into a StorageTexture that the
 * TSL sky and water materials sample. The GLSL WebGL port stays untouched.
 * Inputs: WebGPURenderer, map width/height; cells.dat; form bytes; Cloud Lab
 * common/trace parameter blocks; shaders/cloudlab/webgpu*.wgsl.
 * Outputs: `texture` (StorageTexture RGBA16F) written by trace() for the row
 * band p.rowStart..p.rowStart+p.rowCount; owns all raw GPUTextures, GPUBuffers
 * and pipelines. Dispatches submit to the renderer's device queue before three
 * encodes the main draw, so queue order orders the compute before the dome/water
 * sample it.
 * Invariants: WGSL parameter structs (Common/Trace) are written from packCommon/
 * packTrace in this file; keep both layouts in lockstep. Volume sizes/constants
 * come from cloudLabCatalog.ts. The map texture is allocated in the constructor
 * (before the sky/water materials compile) and repointed into U by the system.
 * How to change safely: edit webgpu*.wgsl and the matching packer together; the
 * map direction math must stay identical to cloudLabUV() in lib/clouds.glsl. */
import * as THREE from 'three';
import { StorageTexture } from 'three/webgpu';
import type { WebGPURenderer } from 'three/webgpu';
import { gpuDeviceOf, gpuTextureOf } from '../../rtHybrid/gpuTextureOf';
import {
  CLOUD_LAB_CELLS_SIZE,
  CLOUD_LAB_FIELD_SIZE,
  CLOUD_LAB_FORM_GRID,
  CLOUD_LAB_LIGHT_SIZE,
} from './cloudLabCatalog';
import { CLOUD_LAB_DETAIL_SIZE } from './cloudLabDetail';
import type { CloudLabCommon, CloudLabTrace } from './cloudLabGpu';
import type { CloudLabDevice } from './cloudLabDevice';
import commonSrc from '../../../shaders/cloudlab/webgpuCommon.wgsl?raw';
import volumeSrc from '../../../shaders/cloudlab/webgpuVolume.wgsl?raw';
import fieldSrc from '../../../shaders/cloudlab/webgpuField.wgsl?raw';
import lightSrc from '../../../shaders/cloudlab/webgpuLight.wgsl?raw';
import mipSrc from '../../../shaders/cloudlab/webgpuMip.wgsl?raw';
import traceBindSrc from '../../../shaders/cloudlab/webgpuTraceBind.wgsl?raw';
import skySrc from '../../../shaders/cloudlab/webgpuSky.wgsl?raw';
import layerSrc from '../../../shaders/cloudlab/webgpuLayer.wgsl?raw';
import layerMainSrc from '../../../shaders/cloudlab/webgpuLayerMain.wgsl?raw';
import { GpuPassTimer } from '../screen/gpuPassTimer';
import { CLOUD_LAB_V1 } from '../../../config/cloudLab';
import { CLOUD_LAB_CLOUDS } from './cloudLabCatalog';
import type { CloudScreenResources } from '../screen/cloudScreenWebGpu';
const FIELD_SHADER = `${commonSrc}\n${volumeSrc}\n${fieldSrc}`;
const LIGHT_SHADER = `${commonSrc}\n${lightSrc}`;
const TRACE_SHADER = `${commonSrc}\n${volumeSrc}\n${traceBindSrc}\n${skySrc}\n${layerSrc}\n${layerMainSrc}`;
const WORKGROUP = 4;
const CELLS_BYTES = CLOUD_LAB_CELLS_SIZE ** 3 * 4;
interface MipStep {
  group: GPUBindGroup;
  x: number;
  y: number;
  z: number;
}
function mipLevels(size: readonly [number, number, number]): number {
  return 1 + Math.floor(Math.log2(Math.max(size[0], size[1], size[2])));
}
function makeTexture(
  device: GPUDevice,
  size: readonly [number, number, number],
  format: GPUTextureFormat,
  levels: number,
  usage: GPUTextureUsageFlags
): GPUTexture {
  return device.createTexture({
    label: 'cloudLab.volume',
    size: { width: size[0], height: size[1], depthOrArrayLayers: size[2] },
    dimension: '3d',
    format,
    mipLevelCount: levels,
    usage,
  });
}

/** Upload a tight 3D byte array with rows padded for WebGPU's 256 B stride. */
function upload3D(
  device: GPUDevice,
  texture: GPUTexture,
  data: Uint8Array,
  size: readonly [number, number, number],
  bytesPerTexel: number
): void {
  const [w, h, d] = size;
  const row = w * bytesPerTexel;
  const stride = Math.ceil(row / 256) * 256;
  const copy = stride === row ? data : new Uint8Array(stride * h * d);
  if (copy !== data) {
    for (let z = 0; z < d; z++) {
      for (let y = 0; y < h; y++) {
        const src = (z * h + y) * row;
        const dst = (z * h + y) * stride;
        copy.set(data.subarray(src, src + row), dst);
      }
    }
  }
  device.queue.writeTexture(
    { texture, mipLevel: 0, origin: { x: 0, y: 0, z: 0 } },
    copy.buffer as ArrayBuffer,
    { bytesPerRow: stride, rowsPerImage: h },
    { width: w, height: h, depthOrArrayLayers: d }
  );
}
export function packCommon(common: CloudLabCommon, grid: readonly [number, number, number]): Float32Array {
  const out = new Float32Array(24);
  out.set(common.span, 0);
  out.set([0, common.center, 0, 0], 4);
  out.set(common.offset, 8);
  out.set(common.sun, 12);
  out.set([common.extinction, common.erosion, common.kind, 0], 16);
  out.set([grid[0], grid[1], grid[2], 0], 20);
  return out;
}
export function packTrace(p: CloudLabTrace, width: number, height: number, rowStart: number, rowCount: number): Float32Array {
  const out = new Float32Array(44);
  out.set([width, height, rowStart, rowCount], 0);
  out.set([p.eye[0], p.eye[1], p.eye[2], 0], 4);
  out.set([p.direct[0], p.direct[1], p.direct[2], 0], 8);
  out.set([p.sky[0], p.sky[1], p.sky[2], 0], 12);
  out.set([p.bounce[0], p.bounce[1], p.bounce[2], 0], 16);
  out.set([p.astroSun[0], p.astroSun[1], p.astroSun[2], 0], 20);
  out.set([p.skyParams[0], p.skyParams[1], p.skyParams[2], p.skyParams[3]], 24);
  out.set([p.skyTune[0], p.skyTune[1], p.skyTune[2], p.skyTune[3]], 28);
  out.set([p.seconds, p.scattering, p.haze, p.quality], 32);
  out.set([p.flow[0], p.flow[1], p.flow[2], 0], 36);
  out.set([p.skyMoon, 0, 0, 0], 40);
  return out;
}
function makeBindGroup(
  device: GPUDevice,
  pipeline: GPUComputePipeline,
  entries: GPUBindGroupEntry[]
): GPUBindGroup {
  return device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries });
}
function makePipeline(device: GPUDevice, code: string): GPUComputePipeline {
  const module = device.createShaderModule({ code });
  return device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } });
}
export class CloudLabWebGpuDevice implements CloudLabDevice {
  readonly texture: THREE.Texture;
  private readonly device: GPUDevice;
  private readonly map: StorageTexture;
  private readonly mapGpu: GPUTexture;
  private readonly width: number;
  private readonly height: number;
  private readonly commonBuf: GPUBuffer;
  private readonly traceBuf: GPUBuffer;
  private readonly cellsSamp: GPUSampler;
  private readonly formSamp: GPUSampler;
  private readonly mipSamp: GPUSampler;
  private cellsTex: GPUTexture | null = null;
  private detailTex: GPUTexture | null = null;
  private readonly detailSamp: GPUSampler;
  private formTex: GPUTexture | null = null;
  private fieldTex: GPUTexture | null = null;
  private lightTex: GPUTexture | null = null;
  private fieldPipe: GPUComputePipeline | null = null;
  private lightPipe: GPUComputePipeline | null = null;
  private mipPipe: GPUComputePipeline | null = null;
  private tracePipe: GPUComputePipeline | null = null;
  private fieldBind: GPUBindGroup | null = null;
  private lightBind: GPUBindGroup | null = null;
  private traceBind: GPUBindGroup | null = null;
  private fieldMips: MipStep[] = [];
  private lightMips: MipStep[] = [];
  private readonly mipBufs: GPUBuffer[] = [];
  private readonly mapTimer: GpuPassTimer;
  constructor(renderer: WebGPURenderer, width: number, height: number) {
    this.width = width;
    this.height = height;
    this.device = gpuDeviceOf(renderer);
    const map = new StorageTexture(width, height);
    map.name = 'cloudLab.layer';
    map.type = THREE.HalfFloatType;
    map.format = THREE.RGBAFormat;
    map.colorSpace = THREE.NoColorSpace;
    map.minFilter = THREE.LinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    map.generateMipmaps = false;
    renderer.initTexture(map);
    this.map = map;
    this.mapGpu = gpuTextureOf(renderer, map);
    this.texture = map;
    this.commonBuf = this.device.createBuffer({
      size: 96,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.traceBuf = this.device.createBuffer({
      size: 176,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.cellsSamp = this.detailSamp = this.device.createSampler({
      addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat',
      magFilter: 'linear', minFilter: 'linear',
    });
    this.formSamp = this.device.createSampler({
      addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', addressModeW: 'clamp-to-edge',
      magFilter: 'linear', minFilter: 'linear',
    });
    // A deck covers the world: past its 21 km volume it repeats, mirrored so no seam shows
    // (clamped, its border slice smears into long rolls to the horizon).
    const kind = CLOUD_LAB_CLOUDS[CLOUD_LAB_V1.family].kind;
    const side: GPUAddressMode = kind === 5 || kind === 7 ? 'mirror-repeat' : 'clamp-to-edge';
    this.mipSamp = this.device.createSampler({
      addressModeU: side, addressModeV: 'clamp-to-edge', addressModeW: side,
      magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear',
    });
    this.mapTimer = new GpuPassTimer(this.device);
  }
  setCells(cells: Uint8Array): void {
    if (cells.length !== CELLS_BYTES) {
      throw new Error(`[cloudLab] noise tile is ${cells.length} bytes, expected ${CELLS_BYTES}`);
    }
    const d = this.device;
    const sampling = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
    const output = sampling | GPUTextureUsage.STORAGE_BINDING;
    const cellsTex = makeTexture(d, [CLOUD_LAB_CELLS_SIZE, CLOUD_LAB_CELLS_SIZE, CLOUD_LAB_CELLS_SIZE],
      'rgba8unorm', 1, sampling);
    upload3D(d, cellsTex, cells, [CLOUD_LAB_CELLS_SIZE, CLOUD_LAB_CELLS_SIZE, CLOUD_LAB_CELLS_SIZE], 4);
    const formTex = makeTexture(d, CLOUD_LAB_FORM_GRID, 'r8unorm', 1, sampling);
    const fieldTex = makeTexture(d, CLOUD_LAB_FIELD_SIZE, 'rgba8unorm', mipLevels(CLOUD_LAB_FIELD_SIZE), output);
    const lightTex = makeTexture(d, CLOUD_LAB_LIGHT_SIZE, 'rgba8unorm', mipLevels(CLOUD_LAB_LIGHT_SIZE), output);
    this.cellsTex = cellsTex; this.formTex = formTex; this.fieldTex = fieldTex; this.lightTex = lightTex;
    const fieldPipe = makePipeline(d, FIELD_SHADER);
    const lightPipe = makePipeline(d, LIGHT_SHADER);
    this.fieldPipe = fieldPipe; this.lightPipe = lightPipe;
    this.mipPipe = makePipeline(d, mipSrc); this.tracePipe = makePipeline(d, TRACE_SHADER);
    const cellsView = cellsTex.createView({ dimension: '3d' }); const formView = formTex.createView({ dimension: '3d' });
    const fieldView = fieldTex.createView({ dimension: '3d' });
    this.fieldBind = makeBindGroup(d, fieldPipe, [
      { binding: 0, resource: { buffer: this.commonBuf } },
      { binding: 1, resource: cellsView },
      { binding: 2, resource: this.cellsSamp },
      { binding: 3, resource: formView },
      { binding: 4, resource: this.formSamp },
      { binding: 5, resource: fieldTex.createView({ dimension: '3d', baseMipLevel: 0, mipLevelCount: 1 }) },
    ]);
    this.lightBind = makeBindGroup(d, lightPipe, [
      { binding: 0, resource: { buffer: this.commonBuf } },
      { binding: 1, resource: fieldView },
      { binding: 2, resource: this.mipSamp },
      { binding: 3, resource: lightTex.createView({ dimension: '3d', baseMipLevel: 0, mipLevelCount: 1 }) },
    ]);
    this.bindTrace(this.detailTex ?? cellsTex);
    this.fieldMips = this.makeMips(fieldTex, CLOUD_LAB_FIELD_SIZE);
    this.lightMips = this.makeMips(lightTex, CLOUD_LAB_LIGHT_SIZE);
  }
  setDetail(data: Uint8Array): void {
    const size = CLOUD_LAB_DETAIL_SIZE;
    if (data.length !== size ** 3 * 4) {
      throw new Error(`[cloudLab] detail tile is ${data.length} bytes, expected ${size ** 3 * 4}`);
    }
    const tex = makeTexture(this.device, [size, size, size], 'rgba8unorm', 1,
      GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
    upload3D(this.device, tex, data, [size, size, size], 4);
    this.detailTex?.destroy();
    this.detailTex = tex;
    this.bindTrace(tex);
  }

  /** Rebuild the map trace bind group (layout:'auto') with the detail volume. */
  private bindTrace(detail: GPUTexture): void {
    if (!this.tracePipe || !this.cellsTex || !this.fieldTex || !this.lightTex) return;
    this.traceBind = makeBindGroup(this.device, this.tracePipe, [
      { binding: 0, resource: { buffer: this.commonBuf } },
      { binding: 1, resource: this.cellsTex.createView({ dimension: '3d' }) },
      { binding: 2, resource: this.cellsSamp },
      { binding: 5, resource: this.fieldTex.createView({ dimension: '3d' }) },
      { binding: 6, resource: this.mipSamp },
      { binding: 7, resource: this.lightTex.createView({ dimension: '3d' }) },
      { binding: 8, resource: this.mipSamp },
      { binding: 9, resource: this.mapGpu.createView() },
      { binding: 10, resource: { buffer: this.traceBuf } },
      { binding: 11, resource: detail.createView({ dimension: '3d' }) },
      { binding: 12, resource: this.detailSamp },
    ]);
  }

  setForm(data: Uint8Array): void {
    if (!this.formTex) return;
    upload3D(this.device, this.formTex, data, CLOUD_LAB_FORM_GRID, 1);
  }
  bakeField(common: CloudLabCommon): void {
    const pipe = this.fieldPipe;
    if (!pipe || !this.fieldBind) return;
    this.writeCommon(common, CLOUD_LAB_FIELD_SIZE);
    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipe);
    pass.setBindGroup(0, this.fieldBind);
    pass.dispatchWorkgroups(
      Math.ceil(CLOUD_LAB_FIELD_SIZE[0] / WORKGROUP),
      Math.ceil(CLOUD_LAB_FIELD_SIZE[1] / WORKGROUP),
      Math.ceil(CLOUD_LAB_FIELD_SIZE[2] / WORKGROUP)
    );
    pass.end();
    this.encodeMips(enc, this.fieldMips);
    this.device.queue.submit([enc.finish()]);
  }
  bakeLight(common: CloudLabCommon): void {
    const pipe = this.lightPipe;
    if (!pipe || !this.lightBind) return;
    this.writeCommon(common, CLOUD_LAB_LIGHT_SIZE);
    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipe);
    pass.setBindGroup(0, this.lightBind);
    pass.dispatchWorkgroups(
      Math.ceil(CLOUD_LAB_LIGHT_SIZE[0] / WORKGROUP),
      Math.ceil(CLOUD_LAB_LIGHT_SIZE[1] / WORKGROUP),
      Math.ceil(CLOUD_LAB_LIGHT_SIZE[2] / WORKGROUP)
    );
    pass.end();
    this.encodeMips(enc, this.lightMips);
    this.device.queue.submit([enc.finish()]);
  }
  trace(p: CloudLabTrace): void {
    if (!this.tracePipe || !this.traceBind) return;
    const rowStart = Math.max(0, Math.min(this.height, Math.floor(p.rowStart)));
    const rowCount = Math.min(this.height - rowStart, Math.max(0, Math.ceil(p.rowCount)));
    if (rowCount <= 0) return;
    this.writeCommon(p, [this.width, this.height, 1]);
    this.device.queue.writeBuffer(this.traceBuf, 0,
      packTrace(p, this.width, this.height, rowStart, rowCount).buffer as ArrayBuffer);
    const enc = this.device.createCommandEncoder();
    const ts = this.mapTimer.writes();
    const pass = enc.beginComputePass(ts ? { timestampWrites: ts } : {});
    pass.setPipeline(this.tracePipe);
    pass.setBindGroup(0, this.traceBind);
    pass.dispatchWorkgroups(Math.ceil(this.width / 8), Math.ceil(rowCount / 8));
    pass.end();
    this.mapTimer.encodeResolve(enc);
    this.device.queue.submit([enc.finish()]);
    this.mapTimer.afterSubmit();
  }

  /** Rolling mean GPU ms of the map trace pass (timestamp-measured; 0 if unsupported). */
  mapMs(): number {
    return this.mapTimer.mean();
  }

  /** Recent (last 4) map band ms for the C4 ray-budget adaptation. */
  mapRecentMs(): number {
    return this.mapTimer.recentMean(4);
  }

  /** Volume textures/samplers the screen-cloud pass binds (null before setCells). */
  screenResources(): CloudScreenResources | null {
    if (!this.cellsTex || !this.formTex || !this.fieldTex || !this.lightTex || !this.detailTex) return null;
    return {
      device: this.device,
      cellsTex: this.cellsTex,
      formTex: this.formTex,
      fieldTex: this.fieldTex,
      lightTex: this.lightTex,
      cellsSamp: this.cellsSamp,
      formSamp: this.formSamp,
      mipSamp: this.mipSamp,
      detailTex: this.detailTex, detailSamp: this.detailSamp,
      commonBuf: this.commonBuf, traceBuf: this.traceBuf,
    };
  }
  dispose(): void {
    this.mapTimer.dispose();
    this.cellsTex?.destroy(); this.detailTex?.destroy(); this.formTex?.destroy();
    this.fieldTex?.destroy(); this.lightTex?.destroy();
    this.commonBuf.destroy();
    this.traceBuf.destroy();
    for (const b of this.mipBufs) b.destroy();
    this.mipBufs.length = 0;
    this.fieldMips = [];
    this.lightMips = [];
    this.fieldBind = null;
    this.lightBind = null;
    this.traceBind = null;
    this.fieldPipe = null; this.lightPipe = null; this.mipPipe = null; this.tracePipe = null;
    this.map.dispose();
  }
  private writeCommon(common: CloudLabCommon, grid: readonly [number, number, number]): void {
    this.device.queue.writeBuffer(this.commonBuf, 0, packCommon(common, grid).buffer as ArrayBuffer);
  }
  private makeMips(texture: GPUTexture, size: readonly [number, number, number]): MipStep[] {
    const pipe = this.mipPipe;
    if (!pipe) return [];
    const steps: MipStep[] = [];
    const levels = mipLevels(size);
    for (let level = 1; level < levels; level++) {
      const x = Math.max(1, size[0] >> level);
      const y = Math.max(1, size[1] >> level);
      const z = Math.max(1, size[2] >> level);
      const buf = this.device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.device.queue.writeBuffer(buf, 0, new Uint32Array([x, y, z, 0]).buffer as ArrayBuffer);
      this.mipBufs.push(buf);
      const group = makeBindGroup(this.device, pipe, [
        { binding: 0, resource: texture.createView({ dimension: '3d', baseMipLevel: level - 1, mipLevelCount: 1 }) },
        { binding: 1, resource: texture.createView({ dimension: '3d', baseMipLevel: level, mipLevelCount: 1 }) },
        { binding: 2, resource: { buffer: buf } },
      ]);
      steps.push({ group, x, y, z });
    }
    return steps;
  }
  private encodeMips(enc: GPUCommandEncoder, steps: readonly MipStep[]): void {
    const pipe = this.mipPipe;
    if (!pipe) return;
    for (const step of steps) {
      const pass = enc.beginComputePass();
      pass.setPipeline(pipe);
      pass.setBindGroup(0, step.group);
      pass.dispatchWorkgroups(
        Math.ceil(step.x / WORKGROUP),
        Math.ceil(step.y / WORKGROUP),
        Math.ceil(step.z / WORKGROUP)
      );
      pass.end();
    }
  }
}