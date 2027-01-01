/* cloudScreenWebGpu.ts - device side of the screen-space cloud trace (C1 + C3 + C2).
 * Purpose: run the half-resolution per-pixel cloud trace on three's raw WebGPU
 * device with 2x2 Bayer temporal reuse (1/4 of the pixels per frame, and every
 * 4th frame skips the trace pass and reconstructs from history only, so the
 * cost duty is 3/4; C3), then hand the reconstructed half-res
 * result to CloudScreenApply (full-res bilateral upsample + blend quad). It
 * reuses the map pass's WGSL look functions (webgpuLayer.wgsl) and the Cloud Lab
 * volume textures/samplers created by CloudLabWebGpuDevice, reads the post
 * target's multisampled scene depth, and owns the half-res working and
 * ping-pong textures. The equirect map stays active for sea/far fog until the
 * screen pass is disabled, in which case the dome falls back to it.
 * Inputs: WebGPURenderer, camera, CloudScreenResources (volume textures and
 * samplers), per-frame CloudLabCommon/CloudLabTrace (same packers as the map),
 * the scene DepthTexture handed in by PostSystemWebGpu.composite().
 * Outputs: trace() and apply() (submit raw compute on the device queue, in
 * that order), screenMs() (rolling GPU ms of trace + reconstruct), applyMs(),
 * and the blend material from CloudScreenApply; A4's CloudScreenEdge traces
 * full-res rays on the compacted edge list before apply.
 * Invariants: trace() runs inside PostSystemWebGpu.composite() AFTER the scene
 * drew into the post target, so the depth GPUTexture exists and the compute
 * submits after three's scene submit on the same queue. Output row 0 = top of
 * the screen. webgpuRecon.wgsl accumulates history with Salvi variance clipping,
 * rayLim class/depth rejection and a stable R2 jitter. History resets (full trace)
 * on frame 0, resize, a > 25 m camera
 * jump or a > 30 deg turn. History ping-pong: hist[curIdx] is this frame's
 * result and hist[1-curIdx] the previous frame's. Storage textures are
 * recreated on drawing-buffer resize; bind groups rebuild when the depth GPU
 * texture or the half-res set changes. How to change safely: keep the Screen
 * uniform layout in lockstep with webgpuScreenCommon.wgsl and the explicit
 * layouts in cloudScreenLayouts.ts; never copy look maths here - edit
 * webgpuLayer.wgsl. */
import * as THREE from 'three';
import { StorageTexture } from 'three/webgpu';
import type { MeshBasicNodeMaterial, WebGPURenderer } from 'three/webgpu';
import { gpuTextureOf } from '../../rtHybrid/gpuTextureOf';
import { U } from '../../shared/uniforms';
import { urlParam } from '../../../core/urlQuery';
import type { CloudLabCommon, CloudLabTrace } from '../lab/cloudLabGpu';
import { packCommon, packTrace } from '../lab/cloudLabWebGpu';
import { GpuPassTimer } from './gpuPassTimer';
import { CloudScreenApply } from './cloudScreenApply';
import { CloudScreenEdge } from './cloudScreenEdge';
import { CloudLens } from './cloudLens';
import { makeScreenStorage, reconLayout, traceLayout, traceVolumeEntries } from './cloudScreenLayouts';
import commonSrc from '../../../shaders/cloudlab/webgpuCommon.wgsl?raw';
import volumeSrc from '../../../shaders/cloudlab/webgpuVolume.wgsl?raw';
import traceBindSrc from '../../../shaders/cloudlab/webgpuTraceBind.wgsl?raw';
import skySrc from '../../../shaders/cloudlab/webgpuSky.wgsl?raw';
import layerSrc from '../../../shaders/cloudlab/webgpuLayer.wgsl?raw';
import screenCommonSrc from '../../../shaders/cloudlab/webgpuScreenCommon.wgsl?raw';
import screenSrc from '../../../shaders/cloudlab/webgpuScreen.wgsl?raw';
import reconSrc from '../../../shaders/cloudlab/webgpuRecon.wgsl?raw';

const TRACE_SHADER = `${commonSrc}\n${volumeSrc}\n${traceBindSrc}\n${skySrc}\n` +
  `${layerSrc}\n${screenCommonSrc}\n${screenSrc}`;
const RECON_SHADER = `${screenCommonSrc}\n${reconSrc}`;
const WORKGROUP = 8;
const SCREEN_BYTES = 60 * 4; // 2 mat4 + 7 vec4 (240 B, matches Screen)
const HISTORY_MOVE_M = 25;
const HISTORY_TURN_COS = Math.cos((30 * Math.PI) / 180);
const MOVE_EPS_M = 0.005;
const MOVE_EPS_COS = Math.cos((0.02 * Math.PI) / 180);

/** Volume textures/samplers the screen pass shares with the map device. */
export interface CloudScreenResources {
  device: GPUDevice;
  cellsTex: GPUTexture;
  formTex: GPUTexture;
  fieldTex: GPUTexture;
  lightTex: GPUTexture;
  cellsSamp: GPUSampler;
  formSamp: GPUSampler;
  mipSamp: GPUSampler;
  detailTex: GPUTexture;
  detailSamp: GPUSampler;
  commonBuf: GPUBuffer;
  traceBuf: GPUBuffer;
}

/** All half-resolution textures of one drawing-buffer size. */
interface HalfSet {
  curCol: StorageTexture;
  curColGpu: GPUTexture;
  zCur: StorageTexture;
  zCurGpu: GPUTexture;
  histCol: [StorageTexture, StorageTexture];
  histColGpu: [GPUTexture, GPUTexture];
  histZ: [StorageTexture, StorageTexture];
  histZGpu: [GPUTexture, GPUTexture];
  rayLim: StorageTexture;
  rayLimGpu: GPUTexture;
}

function makePipe(device: GPUDevice, code: string, layout: GPUBindGroupLayout): GPUComputePipeline {
  const module = device.createShaderModule({ code });
  return device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    compute: { module, entryPoint: 'main' }
  });
}

export class CloudScreenWebGpu {
  private readonly renderer: WebGPURenderer;
  private readonly camera: THREE.Camera;
  private readonly res: CloudScreenResources;
  private readonly device: GPUDevice;
  private readonly commonBuf: GPUBuffer;
  private readonly traceBuf: GPUBuffer;
  private readonly screenBuf: GPUBuffer;
  private readonly mapSamp: GPUSampler;
  private readonly traceLayout: GPUBindGroupLayout;
  private readonly reconLayout: GPUBindGroupLayout;
  private readonly tracePipe: GPUComputePipeline;
  private readonly reconPipe: GPUComputePipeline;
  private readonly traceTimer: GpuPassTimer;
  private readonly reconTimer: GpuPassTimer;
  private readonly apply: CloudScreenApply;
  private readonly edge: CloudScreenEdge;
  private readonly lens: CloudLens;
  private readonly prevViewProj = new THREE.Matrix4();
  private readonly viewProj = new THREE.Matrix4();
  private readonly invViewProj = new THREE.Matrix4();
  private readonly fromEye = new THREE.Matrix4();
  private readonly prevFromEye = new THREE.Matrix4();
  private readonly pos = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly prevPos = new THREE.Vector3(Number.POSITIVE_INFINITY, 0, 0);
  private readonly prevFwd = new THREE.Vector3(0, 0, -1);
  private readonly sizeTmp = new THREE.Vector2();
  private readonly screenData = new Float32Array(SCREEN_BYTES / 4);
  private eyeKm: [number, number, number] = [0, 0, 0];
  private set: HalfSet | null = null;
  private traceBind: GPUBindGroup | null = null;
  private reconBind: [GPUBindGroup | null, GPUBindGroup | null] = [null, null];
  private depthGpu: GPUTexture | null = null;
  private halfW = 0;
  private halfH = 0;
  private fullW = 0;
  private fullH = 0;
  private curIdx = 0;
  private frame = 0;
  private resetHistory = true;
  private lastReset = true;
  private lastSkip = false;
  private lastFull = false;
  private lastBx = 0;
  private lastBy = 0;
  private nextCell = 0;
  private readonly duty: number[] = [];
  private nearM = 0.3;
  private farM = 20000;
  private wind: [number, number, number] = [0, 0, 0];
  private windDt = 0;

  constructor(renderer: WebGPURenderer, camera: THREE.Camera, res: CloudScreenResources) {
    this.renderer = renderer;
    this.camera = camera;
    this.res = res;
    this.device = res.device;
    this.commonBuf = this.device.createBuffer({
      size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
    this.traceBuf = this.device.createBuffer({
      size: 176, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
    this.screenBuf = this.device.createBuffer({
      size: SCREEN_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
    this.mapSamp = this.device.createSampler({
      magFilter: 'linear', minFilter: 'linear',
      addressModeU: 'repeat', addressModeV: 'clamp-to-edge'
    });
    this.traceLayout = traceLayout(this.device);
    this.reconLayout = reconLayout(this.device);
    this.tracePipe = makePipe(this.device, TRACE_SHADER, this.traceLayout);
    this.reconPipe = makePipe(this.device, RECON_SHADER, this.reconLayout);
    this.traceTimer = new GpuPassTimer(this.device);
    this.reconTimer = new GpuPassTimer(this.device);
    this.apply = new CloudScreenApply(renderer, this.device, res.cellsTex, res.cellsSamp);
    this.edge = new CloudScreenEdge(renderer, res);
    this.lens = new CloudLens(renderer, this.device, res, this.commonBuf, this.traceBuf);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.ensureSize(Math.max(1, Math.floor(size.x)), Math.max(1, Math.floor(size.y)));
  }

  /** Push this frame's cloud parameters (same values the map pass gets). */
  update(common: CloudLabCommon, trace: CloudLabTrace): void {
    this.device.queue.writeBuffer(this.commonBuf, 0,
      packCommon(common, [1, 1, 1]).buffer as ArrayBuffer);
    this.device.queue.writeBuffer(this.traceBuf, 0,
      packTrace(trace, 0, 0, 0, 0).buffer as ArrayBuffer);
    this.eyeKm = [trace.eye[0], trace.eye[1], trace.eye[2]];
    // Wind reprojection disabled: on a still camera it smears moving cloud
    // edges (planner A1 fix). Screen.motion stays zero (reserved).
    this.wind = [0, 0, 0];
    this.windDt = 0;
  }

  /** Rolling mean GPU ms per frame of the screen trace + reconstruct passes
   * (trace runs on 3 of every 4 frames; the duty ring scales it to per frame). */
  screenMs(): number {
    return this.traceTimer.mean() * this.traceDuty() + this.reconTimer.mean() + this.edge.edgeMs();
  }
  private traceDuty(): number {
    if (this.duty.length === 0) return 0;
    let sum = 0;
    for (const x of this.duty) sum += x;
    return sum / this.duty.length;
  }
  /** Rolling mean GPU ms of the full-res upsample (apply) pass. */
  applyMs(): number { return this.apply.applyMs(); }

  /** Run the half-res trace + temporal reconstruct for this frame. */
  trace(depth: THREE.DepthTexture): void {
    const size = this.renderer.getDrawingBufferSize(this.sizeTmp);
    const fullW = Math.max(1, Math.floor(size.x));
    const fullH = Math.max(1, Math.floor(size.y));
    this.ensureSize(fullW, fullH);
    const depthGpu = gpuTextureOf(this.renderer, depth);
    if (depthGpu !== this.depthGpu) {
      this.depthGpu = depthGpu;
      this.traceBind = null;
      this.reconBind = [null, null];
    }
    const set = this.set;
    if (!set) return;
    if (!this.traceBind || !this.reconBind[0] || !this.reconBind[1]) {
      this.buildBinds(set, depthGpu);
    }
    this.packScreen();
    const idx = this.curIdx;
    const skip = this.lastSkip;
    this.duty.push(skip ? 0 : 1);
    if (this.duty.length > 30) this.duty.shift();
    const enc = this.device.createCommandEncoder();
    this.lens.run(enc, this.pos);
    if (!skip) {
      const nX = this.lastReset ? this.halfW : Math.ceil((this.halfW - (this.lastFull ? 0 : this.lastBx)) / 2);
      const nY = this.lastReset || this.lastFull ? this.halfH : Math.ceil((this.halfH - this.lastBy) / 2);
      const tsT = this.traceTimer.writes();
      const passT = enc.beginComputePass(tsT ? { timestampWrites: tsT } : {});
      passT.setPipeline(this.tracePipe);
      passT.setBindGroup(0, this.traceBind!);
      passT.dispatchWorkgroups(Math.ceil(nX / WORKGROUP), Math.ceil(nY / WORKGROUP));
      passT.end();
      this.traceTimer.encodeResolve(enc);
    }
    const tsR = this.reconTimer.writes();
    const passR = enc.beginComputePass(tsR ? { timestampWrites: tsR } : {});
    passR.setPipeline(this.reconPipe);
    passR.setBindGroup(0, this.reconBind[idx]!);
    passR.dispatchWorkgroups(Math.ceil(this.halfW / WORKGROUP), Math.ceil(this.halfH / WORKGROUP));
    passR.end();
    this.reconTimer.encodeResolve(enc);
    this.edge.run(enc, this.screenBuf, depthGpu, set.histColGpu[idx]!,
      set.zCurGpu, set.rayLimGpu, fullW, fullH, this.halfW, this.halfH);
    this.edge.encodeTimer(enc);
    this.device.queue.submit([enc.finish()]);
    this.traceTimer.afterSubmit();
    this.reconTimer.afterSubmit();
    this.edge.afterSubmit();
  }

  /** Upsample this frame's reconstructed half-res result; returns the blend materials (sky-sample quad, geometry-sample quad). */
  applyResult(): readonly MeshBasicNodeMaterial[] | null {
    const set = this.set;
    if (!set || !this.depthGpu) return null;
    const mapGpu = gpuTextureOf(this.renderer, U.uCloudLabTex.value);
    this.apply.run(this.depthGpu, set.histColGpu[this.curIdx]!, set.rayLimGpu,
      set.histZGpu[this.curIdx]!, mapGpu, this.mapSamp,
      this.edge.edgeFullGpu()!, this.edge.edgeMaskGpu()!,
      this.traceBuf,
      this.pos, U.uSunDir.value, this.invViewProj,
      urlParam('cloudDbg') === 'path',
      this.fullW, this.fullH, this.halfW, this.halfH, this.nearM, this.farM);
    return this.apply.materials;
  }

  dispose(): void {
    this.traceTimer.dispose();
    this.reconTimer.dispose();
    this.edge.dispose();
    this.lens.dispose();
    this.apply.dispose();
    this.commonBuf.destroy();
    this.traceBuf.destroy();
    this.screenBuf.destroy();
    this.disposeSet();
  }

  /** Whether this frame's view differs from the last (any move or turn). */
  private viewChanged(): boolean {
    return this.pos.distanceToSquared(this.prevPos) > MOVE_EPS_M * MOVE_EPS_M
      || this.fwd.dot(this.prevFwd) < MOVE_EPS_COS;
  }

  /** Camera matrices + Screen uniform; advances the history state for the next frame. */
  private packScreen(): void {
    const cam = this.camera;
    cam.updateMatrixWorld();
    cam.getWorldPosition(this.pos);
    cam.getWorldDirection(this.fwd);
    this.viewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    // both matrices the shaders get work in metres from this eye: far from the origin 32-bit floats cannot
    this.fromEye.makeTranslation(this.pos);
    this.invViewProj.multiplyMatrices(this.viewProj, this.fromEye).invert();
    this.prevFromEye.multiplyMatrices(this.prevViewProj, this.fromEye);
    const persp = cam as THREE.PerspectiveCamera;
    this.nearM = persp.near;
    this.farM = persp.far;
    const moved = this.pos.distanceToSquared(this.prevPos) > HISTORY_MOVE_M * HISTORY_MOVE_M;
    const turned = this.fwd.dot(this.prevFwd) < HISTORY_TURN_COS;
    const k = this.frame;
    const reset = this.resetHistory || k === 0 || moved || turned;
    this.lastReset = reset;
    // 3 of every 4 frames trace a 2x2 Bayer cell; the 4th (k % 4 == 3)
    // reconstructs from history only. Cells advance only on traced frames so
    // all four cells still get refreshed (3 full cycles per 16 frames).
    // A moving camera traces a checkerboard (half the half-res pixels, parity
    // alternating per frame; mode 3): a 1/4
    // Bayer cell + skip frames re-sampled history every frame and smeared the
    // deck into radial streaks and 2x2-cell blocks while walking (12-27 user cam).
    const moving = !reset && this.viewChanged();
    const skip = !reset && !moving && (k & 3) === 3;
    let cell = 0;
    let mode = 0;
    if (reset) {
      mode = 1;
      this.nextCell = 0;
    } else if (moving) {
      mode = 3;
      cell = k & 1; // checkerboard parity, alternating per frame
    } else if (skip) {
      mode = 2;
    } else {
      cell = this.nextCell;
      this.nextCell = (this.nextCell + 1) & 3;
    }
    this.lastSkip = skip;
    this.lastFull = moving; // checkerboard dispatch (half the pixels)
    this.lastBx = (((cell >> 1) & 1) ^ (cell & 1));
    this.lastBy = cell & 1;
    this.curIdx = k & 1;
    const buf = this.screenData;
    buf.set(this.invViewProj.elements, 0);
    buf.set(this.prevFromEye.elements, 16);
    buf.set([this.eyeKm[0], this.eyeKm[1], this.eyeKm[2], 0], 32);
    buf.set([this.pos.x, this.pos.y, this.pos.z, 0], 36);
    buf.set([this.fwd.x, this.fwd.y, this.fwd.z, 0], 40);
    buf.set([this.halfW, this.halfH, this.fullW, this.fullH], 44);
    buf.set([k, this.nearM, this.farM, 0], 48);
    let maxDiff = 0;
    for (let i = 0; i < 16; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(
        (this.viewProj.elements[i] ?? 0) - (this.prevViewProj.elements[i] ?? 0)));
    }
    buf.set([cell, mode, 0, maxDiff <= 1e-6 ? 1 : 0], 52);
    buf.set([this.wind[0], this.wind[1], this.wind[2], this.windDt], 56);
    this.prevViewProj.copy(this.viewProj);
    this.prevPos.copy(this.pos);
    this.prevFwd.copy(this.fwd);
    this.resetHistory = false;
    this.frame += 1;
    this.device.queue.writeBuffer(this.screenBuf, 0, buf.buffer as ArrayBuffer);
  }

  /** Rebuild the trace and ping-pong recon bind groups for the current depth + set. */
  private buildBinds(set: HalfSet, depthGpu: GPUTexture): void {
    const d = this.device;
    const view = (t: GPUTexture): GPUTextureView => t.createView();
    this.traceBind = d.createBindGroup({
      layout: this.traceLayout,
      entries: traceVolumeEntries(this.res, this.screenBuf, depthGpu, set.curColGpu, set.zCurGpu)
    });
    for (let i = 0; i < 2; i++) {
      const prev = 1 - i;
      this.reconBind[i] = d.createBindGroup({
        layout: this.reconLayout,
        entries: [
          { binding: 0, resource: { buffer: this.screenBuf } },
          { binding: 1, resource: view(depthGpu) },
          { binding: 2, resource: view(set.curColGpu) },
          { binding: 3, resource: view(set.zCurGpu) },
          { binding: 4, resource: view(set.histColGpu[prev]!) },
          { binding: 5, resource: view(set.histZGpu[prev]!) },
          { binding: 6, resource: view(set.histColGpu[i]!) },
          { binding: 7, resource: view(set.histZGpu[i]!) },
          { binding: 8, resource: view(set.rayLimGpu) },
        ]
      });
    }
  }

  /** (Re)allocate the half-res textures when the drawing-buffer size changes. */
  private ensureSize(fullW: number, fullH: number): void {
    if (fullW === this.fullW && fullH === this.fullH) return;
    this.fullW = fullW;
    this.fullH = fullH;
    this.halfW = Math.max(1, Math.ceil(fullW / 2));
    this.halfH = Math.max(1, Math.ceil(fullH / 2));
    this.disposeSet();
    const w = this.halfW;
    const h = this.halfH;
    const mkCol = (label: string): StorageTexture => makeScreenStorage(this.renderer, w, h,
      THREE.HalfFloatType, THREE.RGBAFormat, THREE.LinearFilter, label);
    const mkZ = (label: string): StorageTexture => makeScreenStorage(this.renderer, w, h,
      THREE.FloatType, THREE.RedFormat, THREE.NearestFilter, label);
    // zCur is rg32float (x = cloud z km, y = cloud entry km).
    const mkZCur = (label: string): StorageTexture => makeScreenStorage(this.renderer, w, h,
      THREE.FloatType, THREE.RGFormat, THREE.NearestFilter, label);
    const curCol = mkCol('cloudScreen.curCol');
    const zCur = mkZCur('cloudScreen.zCur');
    const histCol: [StorageTexture, StorageTexture] = [
      mkCol('cloudScreen.histCol0'), mkCol('cloudScreen.histCol1')
    ];
    // History Z is rgba32float (x = cloud z km, y = rayLim km, z = sample count n).
    const mkHZ = (label: string): StorageTexture => makeScreenStorage(this.renderer, w, h,
      THREE.FloatType, THREE.RGBAFormat, THREE.NearestFilter, label);
    const histZ: [StorageTexture, StorageTexture] = [
      mkHZ('cloudScreen.histZ0'), mkHZ('cloudScreen.histZ1')
    ];
    const rayLim = mkZ('cloudScreen.rayLim');
    const gpu = (t: StorageTexture): GPUTexture => gpuTextureOf(this.renderer, t);
    this.set = {
      curCol, curColGpu: gpu(curCol), zCur, zCurGpu: gpu(zCur),
      histCol, histColGpu: [gpu(histCol[0]!), gpu(histCol[1]!)],
      histZ, histZGpu: [gpu(histZ[0]!), gpu(histZ[1]!)],
      rayLim, rayLimGpu: gpu(rayLim)
    };
    this.traceBind = null;
    this.reconBind = [null, null];
    this.resetHistory = true;
  }

  /** Release every half-res texture (resize or dispose). */
  private disposeSet(): void {
    const s = this.set;
    if (!s) return;
    s.curCol.dispose();
    s.zCur.dispose();
    s.histCol[0].dispose();
    s.histCol[1].dispose();
    s.histZ[0].dispose();
    s.histZ[1].dispose();
    s.rayLim.dispose();
    this.set = null;
  }
}
