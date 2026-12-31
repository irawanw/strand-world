// forestSunPass.ts - forest canopy shadows without TLAS traversal. Two orthographic sun-depth
// cascades rasterise the same culled forest cubes; the fragment march writes exact impostor
// depth. The near cascade follows the camera; the far one is snapped to a 50 m light-space grid
// and only redrawn when that grid cell changes.
// Invariants: the pipeline gets the SAME impostor constants on vertex and fragment (the fragment
// does the march). Each cascade culls the forest against ITS OWN ortho box (forestCull.wgsl with
// the cascade matrix, no sub-pixel cull): shadows never depend on what the camera sees, so trees
// off-screen still cast and nothing pops when the camera cull changes. The two
// view-projection matrices land in sunVPs[4]/[5] of the shared hero-sun uniform buffer.

import { impostorRenderPipeline } from './siConfig';
import { fitSunBox, snapSunCentre, sunOrthoVP } from './camera';
import { FOREST_SHADOW_V1 } from '../../config/forestShadow';
import { FOREST_SHADOW_REACH_V1 } from '../../lod/forestShadowReach';

export interface SunDrawResources {
  indices: GPUBuffer; boxes: GPUBuffer; corners: GPUBuffer; ibuf: GPUBuffer;
  /** forestCull.wgsl pipeline (null when the forest is empty) and the forest tree count */
  cullPipe: GPUComputePipeline | null; count: number;
}

/** One cascade's own cull: camera uniform, compacted visible list and indirect draw args. */
interface CascadeCull { cam: GPUBuffer; visible: GPUBuffer; args: GPUBuffer; bg: GPUBindGroup }

function makeCascadeCull(d: GPUDevice, draw: SunDrawResources): CascadeCull {
  const cam = d.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const visible = d.createBuffer({ size: Math.max(4, draw.count * 4), usage: GPUBufferUsage.STORAGE });
  const args = d.createBuffer({ size: 20, usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const bg = d.createBindGroup({ layout: draw.cullPipe!.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: cam } }, { binding: 1, resource: { buffer: draw.boxes } },
    { binding: 2, resource: { buffer: visible } }, { binding: 3, resource: { buffer: args } }] });
  return { cam, visible, args, bg };
}

/** forestCull CullCam for a cascade: its ortho matrix as the frustum; image height 1e9 makes every
 * tree "large" (no sub-pixel drop) and the near-trace split is disabled. */
function writeCascadeCullCam(d: GPUDevice, c: CascadeCull, vp: Float32Array, count: number): void {
  const u = new Float32Array(28);
  u.set(vp, 0); u.set([0, 0, 0, 1], 16); u.set([1e9, 1, 0, 0], 20);
  new Uint32Array(u.buffer)[22] = count;
  u.set([0, -1e9, 0, 0], 24);
  d.queue.writeBuffer(c.cam, 0, u.buffer as ArrayBuffer);
}

export interface ForestSunOptions {
  device: GPUDevice;
  shader: string;
  constants: Record<string, number>;
  draw: SunDrawResources;
  inst: GPUBuffer; globals: GPUBuffer; imps: GPUBuffer; plants: GPUBuffer;
  /** X8 I3: same per-tree impostor keep as the primary raster (no double shadow in the band) */
  keepBuf: GPUBuffer;
  atlasAlbedo: GPUTexture; atlasND: GPUTexture; atlasVis: GPUTexture; sampler: GPUSampler;
  sunVPBuf: GPUBuffer; treeCount: number;
  forestCount: number; enabled: boolean;
  sunF: number[];
  timer: { slot: (s: string) => GPURenderPassTimestampWrites } | null;
  /** FS4: three-owned depth textures [near SUN_SIZE², far FAR_SUN_SIZE²]: each cascade is copied
   * into them after its draw; SI keeps sampling its own map/farMap. */
  externalMaps?: [GPUTexture, GPUTexture];
  /** FX6: world AABB of every forest tree [minX,minY,minZ,maxX,maxY,maxZ]: the far cascade is fitted
   * to it once per sun, so it never follows the camera (no step, no fade band crossing trees). */
  forestBounds: number[];
}

export interface ForestSunPass {
  /** near cascade depth (SUN_SIZE²) and far cascade depth (FAR_SUN_SIZE²) */
  map: GPUTexture;
  farMap: GPUTexture;
  samp: GPUSampler;
  /** FX1: exact VPs used this frame (one source for the terrain TSL sampling). */
  nearVP: Float32Array | null;
  farVP: Float32Array | null;
  update: (camF: number[], sunDir?: number[]) => void;
  encode: (enc: GPUCommandEncoder) => void;
}

/** Map sizes (texels) and the near half-width: config/forestShadow.ts. depth32 so the PCF compare
 * uses the exact marched depth. The far map holds the whole forest and is drawn once per sun (FX8). */
const SUN_SIZE = FOREST_SHADOW_V1.nearMapPx;
const FAR_SUN_SIZE = FOREST_SHADOW_V1.farMapPx;
/** Near cascade half-width (m): it follows the camera every frame, its centre snapped to its own
 * light-space texel grid (FX4) so static trees re-rasterise identically. The far cascade covers
 * the whole forest and only moves with the sun (FX6, fitSunBox). */
const NEAR_HALF_M = FOREST_SHADOW_REACH_V1.nearHalfM;
const NEAR_TEXEL_M = 2 * NEAR_HALF_M / SUN_SIZE;

export async function createForestSunPass(o: ForestSunOptions): Promise<ForestSunPass> {
  const d = o.device;
  const enabled = o.forestCount > 0 && o.enabled;
  const mapUsage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC;
  const map = d.createTexture({ size: [SUN_SIZE, SUN_SIZE, 1], format: 'depth32float', usage: mapUsage });
  const farMap = d.createTexture({ size: [FAR_SUN_SIZE, FAR_SUN_SIZE, 1], format: 'depth32float', usage: mapUsage });
  const samp = d.createSampler({ compare: 'less-equal', magFilter: 'linear', minFilter: 'linear' });
  const camN = d.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const camF = d.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let farDirty = true;
  const pass: ForestSunPass = { map, farMap, samp, nearVP: null, farVP: null, update: () => {}, encode: () => {} };
  let update = (_camF: number[], _sun?: number[]): void => {};
  let encode = (_enc: GPUCommandEncoder): void => {};

  if (enabled) {
    d.pushErrorScope('validation');
    const mod = d.createShaderModule({ code: o.shader });
    const pipe = await impostorRenderPipeline(d, {
      layout: 'auto',
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    }, {
      vertex: { module: mod, entryPoint: 'sunVS',
        buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }] },
      fragment: { module: mod, entryPoint: 'sunFS', targets: [] },
    }, o.constants);
    const av = (t: GPUTexture): GPUTextureView => t.createView({ dimension: '2d-array' });
    const entries = (cam: GPUBuffer, visible: GPUBuffer): GPUBindGroupEntry[] => [
      { binding: 6, resource: { buffer: o.inst } }, { binding: 9, resource: { buffer: o.globals } },
      { binding: 15, resource: av(o.atlasAlbedo) }, { binding: 16, resource: av(o.atlasND) },
      { binding: 17, resource: av(o.atlasVis) }, { binding: 18, resource: o.sampler },
      { binding: 19, resource: { buffer: o.imps } }, { binding: 20, resource: { buffer: o.plants } },
      { binding: 22, resource: { buffer: o.draw.indices } }, { binding: 23, resource: { buffer: o.draw.boxes } },
      { binding: 24, resource: { buffer: visible } }, { binding: 25, resource: { buffer: cam } },
      { binding: 28, resource: { buffer: o.keepBuf } },
    ];
    const cullN = makeCascadeCull(d, o.draw), cullF = makeCascadeCull(d, o.draw);
    const bgN = d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: entries(camN, cullN.visible) });
    const bgF = d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: entries(camF, cullF.visible) });
    const err = await d.popErrorScope();
    if (err) throw new Error(err.message);

    const az = o.sunF[0]! * Math.PI / 180, el = o.sunF[1]! * Math.PI / 180;
    const fixedSun = [Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)];
    let lastFarSun = fixedSun.slice();
    // sunDir.w = the map size in texels (sunFS derives its texel and world texel grid from it)
    const writeCam = (buf: GPUBuffer, vp: Float32Array, s: number[], size: number): void => {
      const u = new Float32Array(28);
      u.set(vp, 0); u.set([...s, size], 16);
      d.queue.writeBuffer(buf, 0, u.buffer as ArrayBuffer);
    };
    update = (camFv: number[], sunDir?: number[]): void => {
      // B3: the SI page passes sunDir: []; ?? only catches undefined, so validate length.
      const sun = sunDir && sunDir.length === 3 ? sunDir : fixedSun;
      const cam3 = [camFv[0]!, camFv[1]!, camFv[2]!];
      const nearVP = sunOrthoVP(snapSunCentre(cam3, sun, NEAR_TEXEL_M), NEAR_HALF_M, sun);
      pass.nearVP = nearVP;
      writeCam(camN, nearVP, sun, SUN_SIZE);
      writeCascadeCullCam(d, cullN, nearVP, o.draw.count);
      d.queue.writeBuffer(o.sunVPBuf, 64 * o.treeCount, nearVP.buffer as ArrayBuffer);
      // FX6: the far map holds the whole forest; it is re-drawn only when the sun moved
      // (0.1 deg = cos > 0.9999985) or on the first frame.
      const sunMoved = (sun[0]! * lastFarSun[0]! + sun[1]! * lastFarSun[1]! + sun[2]! * lastFarSun[2]!) < 0.9999985;
      if (!pass.farVP || sunMoved) {
        farDirty = true;
        lastFarSun = sun.slice();
        const fit = fitSunBox(o.forestBounds.slice(0, 3), o.forestBounds.slice(3, 6), sun, FOREST_SHADOW_REACH_V1.farFitMarginM);
        const farVP = sunOrthoVP(fit.centre, fit.half, sun, fit.depth);
        pass.farVP = farVP;
        writeCam(camF, farVP, sun, FAR_SUN_SIZE);
        writeCascadeCullCam(d, cullF, farVP, o.draw.count);
        d.queue.writeBuffer(o.sunVPBuf, 64 * (o.treeCount + 1), farVP.buffer as ArrayBuffer);
      }
    };
    const drawLayer = (enc: GPUCommandEncoder, layer: number, bg: GPUBindGroup, cull: CascadeCull,
      clear: boolean, slotName: string): void => {
      d.queue.writeBuffer(cull.args, 0, new Uint32Array([36, 0, 0, 0, 0]));
      const cp = enc.beginComputePass(); cp.setPipeline(o.draw.cullPipe!); cp.setBindGroup(0, cull.bg);
      cp.dispatchWorkgroups(Math.ceil(o.draw.count / 64)); cp.end();
      const rp = enc.beginRenderPass({
        colorAttachments: [],
        // B1/B2: SI's own maps stay the render targets (bindings 44/46 must see real depth);
        // three's maps are filled by a whole-texture copy below.
        depthStencilAttachment: { view: (layer === 0 ? map : farMap).createView(),
          depthLoadOp: clear ? 'clear' : 'load', depthStoreOp: 'store', depthClearValue: 1 },
        ...(o.timer ? { timestampWrites: o.timer.slot(slotName) } : {}),
      });
      rp.setPipeline(pipe); rp.setBindGroup(0, bg);
      rp.setVertexBuffer(0, o.draw.corners); rp.setIndexBuffer(o.draw.ibuf, 'uint16');
      rp.drawIndexedIndirect(cull.args, 0);
      rp.end();
      const dest = o.externalMaps?.[layer];
      const size = layer === 0 ? SUN_SIZE : FAR_SUN_SIZE;
      if (dest) enc.copyTextureToTexture({ texture: layer === 0 ? map : farMap },
        { texture: dest }, [size, size, 1]);
    };
    encode = (enc: GPUCommandEncoder): void => {
      drawLayer(enc, 0, bgN, cullN, true, 'fsunNear');
      if (farDirty) { drawLayer(enc, 1, bgF, cullF, true, 'fsunFar'); farDirty = false; }
    };
  }
  pass.update = update; pass.encode = encode;
  return pass;
}
