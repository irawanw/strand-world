/* cloudScreenEdge.ts - A4 full-res edge rays on a compacted edge list.
 * Purpose: after half-res recon, detect cloud/geometry edges at half res,
 * compact them into an indirect list capped at 6 % of full-res pixels, and
 * trace 4 jittered full-res rays per edge texel into a full-res edge texture
 * that the apply pass blends over the half-res upsample.
 * Inputs: WebGPURenderer, GPUDevice, CloudScreenResources (same volumes as the
 * screen trace), per-frame Screen uniform, scene depth, recon histCol and rayLim.
 * Outputs: edgeFullGpu() (rgba16float full-res cloud), edgeMaskGpu() (r32float
 * validity), edgeMs() (rolling GPU ms), and occasional count/ms console log.
 * Invariants: compact -> finish -> clearMask -> edgeTrace run in that order;
 * edgeCount is zeroed on the CPU queue before each frame; the list is capped
 * at 6 % of full-res pixels so the full-res ray budget is bounded.
 * How to change safely: keep webgpuEdgeCompact.wgsl and webgpuEdgeTrace.wgsl
 * packPx() and the 4x grouping in lockstep; never copy look maths here. */
import * as THREE from 'three';
import { StorageTexture } from 'three/webgpu';
import type { WebGPURenderer } from 'three/webgpu';
import { gpuTextureOf } from '../../rtHybrid/gpuTextureOf';
import { GpuPassTimer } from './gpuPassTimer';
import { makeScreenStorage, edgeCompactLayout, edgeTraceLayout, traceVolumeEntries } from './cloudScreenLayouts';
import type { CloudScreenResources } from './cloudScreenWebGpu';
import commonSrc from '../../../shaders/cloudlab/webgpuCommon.wgsl?raw';
import volumeSrc from '../../../shaders/cloudlab/webgpuVolume.wgsl?raw';
import traceBindSrc from '../../../shaders/cloudlab/webgpuTraceBind.wgsl?raw';
import skySrc from '../../../shaders/cloudlab/webgpuSky.wgsl?raw';
import layerSrc from '../../../shaders/cloudlab/webgpuLayer.wgsl?raw';
import screenCommonSrc from '../../../shaders/cloudlab/webgpuScreenCommon.wgsl?raw';
import compactSrc from '../../../shaders/cloudlab/webgpuEdgeCompact.wgsl?raw';
import traceSrc from '../../../shaders/cloudlab/webgpuEdgeTrace.wgsl?raw';

const COMPACT_SHADER = `${screenCommonSrc}\n${compactSrc}`;
const TRACE_SHADER = `${commonSrc}\n${volumeSrc}\n${traceBindSrc}\n${skySrc}\n` +
  `${layerSrc}\n${screenCommonSrc}\n${traceSrc}`;
const WORKGROUP = 8;
const MAX_EDGE_FRAC = 0.06;

function pipe(device: GPUDevice, code: string, layout: GPUBindGroupLayout, entry: string): GPUComputePipeline {
  return device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    compute: { module: device.createShaderModule({ code }), entryPoint: entry }
  });
}

export class CloudScreenEdge {
  private readonly renderer: WebGPURenderer;
  private readonly device: GPUDevice;
  private readonly res: CloudScreenResources;
  private readonly compactLayout: GPUBindGroupLayout;
  private readonly traceLayout: GPUBindGroupLayout;
  private readonly compactPipe: GPUComputePipeline;
  private readonly finishPipe: GPUComputePipeline;
  private readonly clearPipe: GPUComputePipeline;
  private readonly tracePipe: GPUComputePipeline;
  private readonly countBuf: GPUBuffer;
  private listBuf: GPUBuffer;
  private readonly dispatchBuf: GPUBuffer;
  private readonly readBuf: GPUBuffer;
  private readonly timer: GpuPassTimer;
  private readonly zero = new Uint32Array([0]);
  private edgeFull: StorageTexture | null = null;
  private edgeMask: StorageTexture | null = null;
  private edgeFullTex: GPUTexture | null = null;
  private edgeMaskTex: GPUTexture | null = null;
  private compactBind: GPUBindGroup | null = null;
  private traceBind: GPUBindGroup | null = null;
  private fullW = 0;
  private fullH = 0;
  private frames = 0;
  private busy = false;
  private pendingRead = false;

  constructor(renderer: WebGPURenderer, res: CloudScreenResources) {
    this.renderer = renderer;
    this.res = res;
    this.device = res.device;
    this.compactLayout = edgeCompactLayout(res.device);
    this.traceLayout = edgeTraceLayout(res.device);
    this.compactPipe = pipe(res.device, COMPACT_SHADER, this.compactLayout, 'compact');
    this.finishPipe = pipe(res.device, COMPACT_SHADER, this.compactLayout, 'finish');
    this.clearPipe = pipe(res.device, COMPACT_SHADER, this.compactLayout, 'clearMask');
    this.tracePipe = pipe(res.device, TRACE_SHADER, this.traceLayout, 'main');
    this.countBuf = res.device.createBuffer({
      size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
    });
    this.readBuf = res.device.createBuffer({
      size: 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
    });
    // Upper bound: 6 % of full-res pixels, allocated on resize.
    this.listBuf = res.device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE });
    this.dispatchBuf = res.device.createBuffer({
      size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT
    });
    this.timer = new GpuPassTimer(res.device);
  }

  edgeFullGpu(): GPUTexture | null { return this.edgeFullTex; }
  edgeMaskGpu(): GPUTexture | null { return this.edgeMaskTex; }
  edgeMs(): number { return this.timer.mean(); }

  /** Reallocate full-res edge textures/buffers when the drawing-buffer size changes. */
  ensureSize(fullW: number, fullH: number): void {
    if (fullW === this.fullW && fullH === this.fullH) return;
    this.fullW = fullW; this.fullH = fullH;
    const maxTexels = Math.max(16, Math.ceil(fullW * fullH * MAX_EDGE_FRAC));
    this.listBuf.destroy();
    this.listBuf = this.device.createBuffer({
      size: maxTexels * 4, usage: GPUBufferUsage.STORAGE
    });
    this.edgeFull?.dispose(); this.edgeMask?.dispose();
    this.edgeFull = makeScreenStorage(this.renderer, fullW, fullH,
      THREE.HalfFloatType, THREE.RGBAFormat, THREE.NearestFilter, 'cloudScreen.edgeFull');
    this.edgeMask = makeScreenStorage(this.renderer, fullW, fullH,
      THREE.FloatType, THREE.RedFormat, THREE.NearestFilter, 'cloudScreen.edgeMask');
    this.edgeFullTex = gpuTextureOf(this.renderer, this.edgeFull);
    this.edgeMaskTex = gpuTextureOf(this.renderer, this.edgeMask);
    this.compactBind = null; this.traceBind = null;
  }

  /** Encode compact -> finish -> clearMask -> indirect full-res edge trace. */
  run(enc: GPUCommandEncoder, screenBuf: GPUBuffer, depthGpu: GPUTexture,
    histColGpu: GPUTexture, zCurGpu: GPUTexture, rayLimGpu: GPUTexture,
    fullW: number, fullH: number, halfW: number, halfH: number): void {
    this.ensureSize(fullW, fullH);
    this.device.queue.writeBuffer(this.countBuf, 0, this.zero);
    if (!this.compactBind || !this.traceBind || !this.edgeFullTex || !this.edgeMaskTex) {
      this.buildBinds(screenBuf, depthGpu, histColGpu, zCurGpu, rayLimGpu);
    }
    const pC = enc.beginComputePass();
    pC.setPipeline(this.compactPipe); pC.setBindGroup(0, this.compactBind!);
    pC.dispatchWorkgroups(Math.ceil(halfW / WORKGROUP), Math.ceil(halfH / WORKGROUP)); pC.end();
    const pF = enc.beginComputePass();
    pF.setPipeline(this.finishPipe); pF.setBindGroup(0, this.compactBind!);
    pF.dispatchWorkgroups(1); pF.end();
    const pM = enc.beginComputePass();
    pM.setPipeline(this.clearPipe); pM.setBindGroup(0, this.compactBind!);
    pM.dispatchWorkgroups(Math.ceil(this.fullW / WORKGROUP), Math.ceil(this.fullH / WORKGROUP)); pM.end();
    const pT = enc.beginComputePass();
    pT.setPipeline(this.tracePipe); pT.setBindGroup(0, this.traceBind!);
    pT.dispatchWorkgroupsIndirect(this.dispatchBuf, 0); pT.end();
    this.frames += 1;
    if (this.frames % 120 === 0 && !this.busy) {
      this.busy = true;
      this.pendingRead = true;
      enc.copyBufferToBuffer(this.countBuf, 0, this.readBuf, 0, 4);
    }
  }

  /** Caller encodes passes onto its encoder, then calls encodeTimer + afterSubmit. */
  encodeTimer(enc: GPUCommandEncoder): void { this.timer.encodeResolve(enc); }
  afterSubmit(): void {
    this.timer.afterSubmit();
    if (!this.pendingRead) return;
    this.pendingRead = false;
    this.readBuf.mapAsync(GPUMapMode.READ).then(() => {
      const n = new Uint32Array(this.readBuf.getMappedRange().slice(0))[0] ?? 0;
      this.readBuf.unmap();
      const cap = Math.ceil(this.fullW * this.fullH * MAX_EDGE_FRAC);
      const pct = (100 * n / Math.max(1, this.fullW * this.fullH)).toFixed(2);
      console.info(`[cloudEdge] count=${n}/${cap} (${pct}% full-res) edgeMs=${this.edgeMs().toFixed(3)}`);
      this.busy = false;
    }).catch(() => { this.busy = false; });
  }

  dispose(): void {
    this.timer.dispose();
    this.countBuf.destroy(); this.listBuf.destroy(); this.dispatchBuf.destroy(); this.readBuf.destroy();
    this.edgeFull?.dispose(); this.edgeMask?.dispose();
  }

  private buildBinds(screenBuf: GPUBuffer, depthGpu: GPUTexture,
    histColGpu: GPUTexture, zCurGpu: GPUTexture, rayLimGpu: GPUTexture): void {
    const d = this.device;
    const view = (t: GPUTexture): GPUTextureView => t.createView();
    const compactEntries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: screenBuf } },
      { binding: 1, resource: view(histColGpu) },
      { binding: 2, resource: view(rayLimGpu) },
      { binding: 3, resource: { buffer: this.countBuf } },
      { binding: 4, resource: { buffer: this.listBuf } },
      { binding: 5, resource: { buffer: this.dispatchBuf } },
      { binding: 6, resource: view(this.edgeMaskTex!) },
    ];
    this.compactBind = d.createBindGroup({ layout: this.compactLayout, entries: compactEntries });
    const entries = traceVolumeEntries(this.res, screenBuf, depthGpu, histColGpu, zCurGpu);
    entries.push(
      { binding: 16, resource: { buffer: this.listBuf } },
      { binding: 17, resource: view(this.edgeFullTex!) },
      { binding: 18, resource: view(this.edgeMaskTex!) },
    );
    this.traceBind = d.createBindGroup({ layout: this.traceLayout, entries });
  }
}
