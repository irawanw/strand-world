// frameEncode.ts - S3: record one frame's GPU commands. Bakes the sun shadow map on a sun change,
// writes the hero cull planes, runs the forest cull/vis, then dispatches trace + TAA and resolves
// timestamps. Shadow bake state is held in this factory's closure, not in the frame loop.

import { frustumPlanesFromGlobals, viewProjFromGlobals } from './camera';
import type { SiForest } from './forestModule';

export interface EncodeOptions {
  device: GPUDevice;
  /** FS1: forest-owned cull/sun/vis recording; the inline fields below are the fallback. */
  forest?: SiForest;
  width: number; height: number;
  camF: number[];
  sunKey: string;
  noShadowMap: boolean;
  shadowEvery: boolean;
  slot: boolean;
  rasterSlotOn: boolean;
  forestNear: number;
  forestCount: number;
  noCull: boolean;
  skipDraw: boolean;
  cullGroups: number;
  heroPartOffset: number;
  timer: { slot: (s: string) => GPURenderPassTimestampWrites | undefined; resolve: (enc: GPUCommandEncoder) => void } | null;
  shadowEncode: ((enc: GPUCommandEncoder, tw?: GPURenderPassTimestampWrites) => void) | undefined;
  rasterEncode: ((enc: GPUCommandEncoder, tw?: GPURenderPassTimestampWrites) => void) | undefined;
  forestCull: ((enc: GPUCommandEncoder) => void) | null;
  forestEncode: ((enc: GPUCommandEncoder) => void) | null;
  forestSun: { update: (cam: number[]) => void; encode: (enc: GPUCommandEncoder) => void } | null;
  planesBuf: GPUBuffer; countsBuf: GPUBuffer; visCfgBuf: GPUBuffer;
  forestViewBuf: GPUBuffer; forestCullBuf: GPUBuffer;
  tracePipe: GPUComputePipeline; traceBg: GPUBindGroup;
  taaPipe: GPUComputePipeline; taaBg: GPUBindGroup[];
}

const halton = (v: number, b: number): number => {
  let i = v, f = 1, r = 0;
  while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); }
  return r;
};

export function makeEncoder(o: EncodeOptions) {
  let shadowKey = '', shadowDirty = true, renders = 0;
  const encode = (enc: GPUCommandEncoder, f: number, gg: Float32Array): void => {
    const d = o.device;
    const key = o.sunKey;
    if (key !== shadowKey) { shadowKey = key; shadowDirty = true; }
    if (o.shadowEncode && !o.noShadowMap && (shadowDirty || o.shadowEvery)) {
      o.shadowEncode(enc, o.timer?.slot('shadow')); shadowDirty = false; renders++;
    }
    const gf = new Float32Array(gg.buffer);
    if (o.rasterEncode && o.rasterSlotOn) {
      d.queue.writeBuffer(o.planesBuf, 0, frustumPlanesFromGlobals(gf));
      d.queue.writeBuffer(o.countsBuf, 0, new Uint32Array(o.cullGroups));
      const fi = (f % 32) + 1;
      d.queue.writeBuffer(o.visCfgBuf, 0, new Float32Array([o.heroPartOffset, halton(fi, 2), halton(fi, 3), o.slot && !o.rasterSlotOn ? 1 : 0]));
      o.rasterEncode(enc, o.timer?.slot('raster'));
    }
    if (o.forest) {
      o.forest.encode(enc, { camPos: o.camF, camBasis: gf, W: o.width, H: o.height, sunDir: [] });
    } else if (o.forestEncode) {
      const vp = viewProjFromGlobals(gf);
      const fv = new Float32Array(28);
      fv.set(vp, 0); fv.set([o.camF[0]!, o.camF[1]!, o.camF[2]!, 1], 16); fv.set([o.height, 0, 0, 0], 20);
      d.queue.writeBuffer(o.forestViewBuf, 0, fv);
      const cc = new Float32Array(28);
      cc.set(vp, 0); cc.set([o.camF[0]!, o.camF[1]!, o.camF[2]!, 1], 16);
      cc.set([o.height, gf[11]!, 0, 0], 20);
      new Uint32Array(cc.buffer)[22] = o.forestCount;
      new Uint32Array(cc.buffer)[23] = new Uint32Array(gg.buffer)[26]!;
      cc[24] = o.noCull ? 1 : 0;
      cc[25] = o.forestNear > 0 ? o.forestNear : -1e9;
      d.queue.writeBuffer(o.forestCullBuf, 0, cc);
      if (o.forestCull) o.forestCull(enc);
      // Sun cascades share the culled list and must be drawn before the vis matte.
      if (o.forestSun) { o.forestSun.update(o.camF); o.forestSun.encode(enc); }
      if (!o.skipDraw) o.forestEncode(enc);
    }
    const dp: GPUComputePassDescriptor = o.timer ? { timestampWrites: o.timer.slot('trace') } : {};
    const cp = enc.beginComputePass(dp);
    cp.setPipeline(o.tracePipe); cp.setBindGroup(0, o.traceBg);
    cp.dispatchWorkgroups(Math.ceil(o.width / 8), Math.ceil(o.height / 8)); cp.end();
    const dt: GPUComputePassDescriptor = o.timer ? { timestampWrites: o.timer.slot('taa') } : {};
    const ct = enc.beginComputePass(dt);
    ct.setPipeline(o.taaPipe); ct.setBindGroup(0, o.taaBg[f & 1]!);
    ct.dispatchWorkgroups(Math.ceil(o.width / 8), Math.ceil(o.height / 8)); ct.end();
    if (o.timer) o.timer.resolve(enc);
  };
  return { encode, shadowRenders: (): number => renders };
}
