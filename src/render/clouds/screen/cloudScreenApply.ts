/* cloudScreenApply.ts - full-res depth-aware upsample + blend material for the screen clouds (C2).
 * Purpose: run webgpuApply.wgsl (one timestamped compute submit per frame) and expose the
 * MeshBasicNodeMaterial that PostSystemWebGpu draws as a full-screen quad INTO the scene target
 * before bloom: premultiplied cloud rgb + T blended as dst*T + cloud (CustomBlending).
 * Inputs: WebGPURenderer + GPUDevice; per frame the depth GPUTexture, the reconstructed half-res
 * cloud colour + ray-limit + cloud-Z GPUTextures, the equirect Cloud Lab map (leaf-gap sky
 * fallback) and the camera matrices/near/far.
 * Outputs: `material` (samples the full-res cloud texture with the row flip), applyMs() (rolling
 * GPU ms of the upsample), owns the full-res rgba16float StorageTexture, pipeline, uniform buffer.
 * Invariants: the full-res texture is recreated on drawing-buffer resize and the texture node's
 * value is repointed; the quad samples row 0 as top via vec2(uv.x, 1-uv.y) like postSystemWebGpu's
 * passMaterial; depthTest/depthWrite off so scene depth stays for fog; blend is ONE dst*T + cloud.
 * How to change safely: keep the Apply block (APPLY_BYTES) in lockstep with
 * webgpuApply.wgsl and the blend factors as the premultiplied-over formula or clouds double-darken. */
import * as THREE from 'three';
import { MeshBasicNodeMaterial, StorageTexture } from 'three/webgpu';
import type { Node, WebGPURenderer } from 'three/webgpu';
import { float, texture, uv, vec2 } from 'three/tsl';
import { gpuTextureOf } from '../../rtHybrid/gpuTextureOf';
import { GpuPassTimer } from './gpuPassTimer';
import { applyLayout, makeScreenStorage, ringLayout } from './cloudScreenLayouts';
import screenCommonSrc from '../../../shaders/cloudlab/webgpuScreenCommon.wgsl?raw';
import applySrc from '../../../shaders/cloudlab/webgpuApply.wgsl?raw';
import commonSrc from '../../../shaders/cloudlab/webgpuCommon.wgsl?raw';
import skyDeclSrc from '../../../shaders/cloudlab/webgpuApplySkyDecl.wgsl?raw';
import skySrc from '../../../shaders/cloudlab/webgpuSky.wgsl?raw';
import fogSrc from '../../../shaders/cloudlab/webgpuValleyFog.wgsl?raw';
import { U } from '../../shared/uniforms';
import { fogNoise, packFog, shoreMap } from './valleyFog';
import { HAZE_V1, hazeSigma } from '../../../config/haze';
import { urlParam } from '../../../core/urlQuery';

/** DIAGNOSTIC tuning arms (never needed to play): ?hazeK= scales sigma0, ?hazeH= the
 *  e-folding height in metres. Read once. */
const HAZE_DBG = (() => {
  const k = Number(urlParam('hazeK')), h = Number(urlParam('hazeH'));
  return { k: Number.isFinite(k) && urlParam('hazeK') !== null ? k : 1, h: h > 0 ? h : null };
})();

/** One declaration from webgpuCommon.wgsl, verbatim (the apply pass cannot take its binding 0). */
function liftDecl(src: string, head: string, end: string): string {
  const i = src.indexOf(head);
  const j = i < 0 ? -1 : src.indexOf(end, i);
  if (j < 0) throw new Error(`cloudScreenApply: '${head}' missing from webgpuCommon.wgsl`);
  return src.slice(i, j + end.length);
}
const APPLY_SHADER = [screenCommonSrc, liftDecl(commonSrc, 'struct Trace {', '};'),
  liftDecl(commonSrc, 'fn sstep(', '\n}'), skyDeclSrc, skySrc, applySrc, fogSrc].join('\n');
const WORKGROUP = 8;
const RING_W = 256; // webgpuApply.wgsl RING_W
const APPLY_BYTES = 224; // Apply { res, cam, camWorld, sunDir vec4, invViewProj mat4, haze, fogA, fogB, smokeA, smokeB, high vec4 }
type TexNode = Node<'vec4'> & { sample(coord: Node<'vec2'>): Node<'vec4'> };

/* The blend quads sit on the far plane (frag depth 1) and depth-test against the MSAA
 * scene depth PER SAMPLE: the sky quad (LessEqual) lands only on cleared sky samples,
 * the geometry quad (Greater) only on geometry samples. A pixel half leaf, half sky
 * then gets the sky cloud on its sky samples and nothing / fog on its leaf samples;
 * one mixed value per pixel left the blue sky of the resolve showing through
 * f*(1-f) of a dark cloud at every anti-aliased leaf edge (12-28 crown fringe). */
function blendMaterial(name: string, node: TexNode, func: THREE.DepthModes): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    depthTest: true, depthWrite: false, depthFunc: func, fog: false, transparent: true,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor
  });
  mat.name = name;
  mat.colorNode = node.sample(vec2(uv().x, float(1).sub(uv().y)));
  mat.depthNode = float(1);
  return mat;
}

export class CloudScreenApply {
  /** [sky-sample quad, geometry-sample quad], drawn in this order into the scene target. */
  readonly materials: readonly MeshBasicNodeMaterial[];
  private readonly renderer: WebGPURenderer;
  private readonly device: GPUDevice;
  private readonly pipe: GPUComputePipeline;
  private readonly ringPipe: GPUComputePipeline;
  private readonly ringLay: GPUBindGroupLayout;
  private readonly ringTex: GPUTexture;
  private readonly fogTex: GPUTexture;
  private readonly fogSamp: GPUSampler;
  private readonly shore: ReturnType<typeof shoreMap>;
  private ringBind: GPUBindGroup | null = null;
  private readonly layout: GPUBindGroupLayout;
  private readonly uBuf: GPUBuffer;
  private readonly timer: GpuPassTimer;
  private readonly cloudNode: TexNode;
  private readonly geomNode: TexNode;
  private fullTex: StorageTexture;
  private fullGpu: GPUTexture;
  private geomTex: StorageTexture;
  private geomGpu: GPUTexture;
  private fullW = 0;
  private fullH = 0;
  private bind: GPUBindGroup | null = null;
  private lastDepth: GPUTexture | null = null;
  private lastCol: GPUTexture | null = null;
  private lastRay: GPUTexture | null = null;
  private lastZ: GPUTexture | null = null;
  private lastMap: GPUTexture | null = null;
  private lastSamp: GPUSampler | null = null;
  private lastEdgeFull: GPUTexture | null = null;
  private lastEdgeMask: GPUTexture | null = null;
  private lastFull: GPUTexture | null = null;
  private lastTrace: GPUBuffer | null = null;

  constructor(renderer: WebGPURenderer, device: GPUDevice, private readonly cells: GPUTexture, private readonly cellSamp: GPUSampler) {
    this.renderer = renderer;
    this.device = device;
    this.layout = applyLayout(device);
    const module = device.createShaderModule({ code: APPLY_SHADER });
    this.pipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.layout] }),
      compute: { module, entryPoint: 'main' }
    });
    this.ringLay = ringLayout(device);
    this.ringPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.ringLay] }),
      compute: { module, entryPoint: 'ring' }
    });
    this.ringTex = device.createTexture({
      size: { width: RING_W, height: 1 }, format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING
    });
    this.fogTex = fogNoise(device);
    this.shore = shoreMap(device);
    this.fogSamp = device.createSampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear' });
    this.uBuf = device.createBuffer({
      size: APPLY_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
    this.timer = new GpuPassTimer(device);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.fullW = Math.max(1, Math.floor(size.x));
    this.fullH = Math.max(1, Math.floor(size.y));
    this.fullTex = this.makeFull(this.fullW, this.fullH);
    this.fullGpu = gpuTextureOf(renderer, this.fullTex);
    this.geomTex = this.makeFull(this.fullW, this.fullH);
    this.geomGpu = gpuTextureOf(renderer, this.geomTex);
    this.cloudNode = texture(this.fullTex) as unknown as TexNode;
    this.geomNode = texture(this.geomTex) as unknown as TexNode;
    this.materials = [
      blendMaterial('cloudScreen.apply', this.cloudNode, THREE.LessEqualDepth),
      blendMaterial('cloudScreen.applyGeom', this.geomNode, THREE.GreaterDepth)
    ];
  }

  /** Rolling mean GPU ms of the upsample compute pass. */
  applyMs(): number { return this.timer.mean(); }

  /** Run the full-res upsample for this frame; call right before drawing `material` into scene. */
  run(depthGpu: GPUTexture, colGpu: GPUTexture, rayGpu: GPUTexture, zGpu: GPUTexture,
    mapGpu: GPUTexture, mapSamp: GPUSampler, edgeFullGpu: GPUTexture, edgeMaskGpu: GPUTexture,
    traceBuf: GPUBuffer,
    camWorld: THREE.Vector3, sunDir: THREE.Vector3, invViewProj: THREE.Matrix4, debugPath: boolean,
    fullW: number, fullH: number, halfW: number, halfH: number, near: number, far: number): void {
    if (fullW !== this.fullW || fullH !== this.fullH) this.resize(fullW, fullH);
    if (this.bind === null || depthGpu !== this.lastDepth || colGpu !== this.lastCol
      || rayGpu !== this.lastRay || zGpu !== this.lastZ || mapGpu !== this.lastMap
      || mapSamp !== this.lastSamp || edgeFullGpu !== this.lastEdgeFull
      || edgeMaskGpu !== this.lastEdgeMask || this.fullGpu !== this.lastFull
      || traceBuf !== this.lastTrace) {
      // fullGpu and geomGpu are recreated together on resize, so one check covers both.
      this.lastDepth = depthGpu;
      this.lastCol = colGpu;
      this.lastRay = rayGpu;
      this.lastZ = zGpu;
      this.lastMap = mapGpu;
      this.lastSamp = mapSamp;
      this.lastEdgeFull = edgeFullGpu;
      this.lastEdgeMask = edgeMaskGpu;
      this.lastFull = this.fullGpu;
      this.lastTrace = traceBuf;
      this.bind = this.device.createBindGroup({
        layout: this.layout,
        entries: [
          { binding: 0, resource: { buffer: this.uBuf } },
          { binding: 1, resource: depthGpu.createView() },
          { binding: 2, resource: colGpu.createView() },
          { binding: 3, resource: rayGpu.createView() },
          { binding: 4, resource: this.fullGpu.createView() },
          { binding: 5, resource: zGpu.createView() },
          { binding: 6, resource: mapGpu.createView() },
          { binding: 7, resource: mapSamp },
          { binding: 8, resource: edgeFullGpu.createView() },
          { binding: 9, resource: edgeMaskGpu.createView() },
          { binding: 10, resource: this.geomGpu.createView() },
          { binding: 11, resource: { buffer: traceBuf } },
          { binding: 13, resource: this.ringTex.createView() },
          { binding: 14, resource: this.fogTex.createView() },
          { binding: 15, resource: this.fogSamp },
          { binding: 16, resource: this.shore.tex.createView() },
          { binding: 17, resource: this.cells.createView({ dimension: '3d' }) },
          { binding: 18, resource: this.cellSamp },
        ]
      });
      this.ringBind = this.device.createBindGroup({
        layout: this.ringLay,
        entries: [
          { binding: 0, resource: { buffer: this.uBuf } },
          { binding: 6, resource: mapGpu.createView() },
          { binding: 7, resource: mapSamp },
          { binding: 11, resource: { buffer: traceBuf } },
          { binding: 12, resource: this.ringTex.createView() },
        ]
      });
    }
    const u = new Float32Array(APPLY_BYTES / 4);
    u.set([fullW, fullH, halfW, halfH], 0);
    u.set([near, far, debugPath ? 1 : 0, 0], 4);
    u.set([camWorld.x, camWorld.y, camWorld.z, 0], 8);
    u.set([sunDir.x, sunDir.y, sunDir.z, 0], 12);
    u.set(invViewProj.elements, 16);
    u.set([hazeSigma(sunDir.y) * HAZE_DBG.k, HAZE_DBG.h ?? HAZE_V1.heightM, HAZE_V1.baseY, 0], 32);
    this.shore.update();
    u.set(packFog(U.uTime.value), 36);
    this.device.queue.writeBuffer(this.uBuf, 0, u.buffer as ArrayBuffer);
    const enc = this.device.createCommandEncoder();
    const rp = enc.beginComputePass();
    rp.setPipeline(this.ringPipe);
    rp.setBindGroup(0, this.ringBind!);
    rp.dispatchWorkgroups(Math.ceil(RING_W / 64));
    rp.end();
    const ts = this.timer.writes();
    const pass = enc.beginComputePass(ts ? { timestampWrites: ts } : {});
    pass.setPipeline(this.pipe);
    pass.setBindGroup(0, this.bind);
    pass.dispatchWorkgroups(Math.ceil(fullW / WORKGROUP), Math.ceil(fullH / WORKGROUP));
    pass.end();
    this.timer.encodeResolve(enc);
    this.device.queue.submit([enc.finish()]);
    this.timer.afterSubmit();
  }

  dispose(): void {
    this.timer.dispose();
    this.uBuf.destroy();
    this.ringTex.destroy();
    this.fogTex.destroy();
    this.shore.tex.destroy();
    for (const m of this.materials) m.dispose();
    this.fullTex.dispose();
    this.geomTex.dispose();
  }

  private makeFull(w: number, h: number): StorageTexture {
    return makeScreenStorage(this.renderer, w, h, THREE.HalfFloatType, THREE.RGBAFormat,
      THREE.LinearFilter, 'cloudScreen.full');
  }

  /** Recreate the full-res cloud texture on drawing-buffer resize; repoint the TSL node. */
  private resize(fullW: number, fullH: number): void {
    this.fullW = fullW;
    this.fullH = fullH;
    this.fullTex.dispose();
    this.fullTex = this.makeFull(fullW, fullH);
    this.fullGpu = gpuTextureOf(this.renderer, this.fullTex);
    (this.cloudNode as unknown as { value: THREE.Texture }).value = this.fullTex;
    this.geomTex.dispose();
    this.geomTex = this.makeFull(fullW, fullH);
    this.geomGpu = gpuTextureOf(this.renderer, this.geomTex);
    (this.geomNode as unknown as { value: THREE.Texture }).value = this.geomTex;
    this.bind = null;
  }
}
