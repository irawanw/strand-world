// rasterSetup.ts - M4: every uniform buffer and pipeline the raster/hero passes need. Builds the
// hero pass, the baked per-tree sun shadow map and returns one object; the caller never assembles
// individual buffers or bind groups for raster work.

import { createHeroRaster, type Draw } from './heroRaster';
import { fadeUniform } from './fadeState';
import { createSunShadow } from './sunShadow';

export interface RasterOptions {
  device: GPUDevice;
  makeBuffer: (data: ArrayBufferView, usage: GPUBufferUsageFlags) => GPUBuffer;
  renderW: number; renderH: number;
  slot: boolean; hero: number; nanite: number; origVertCount: number; raster: boolean; noShadowMap: boolean;
  woodLod: { groups: unknown[] } | null;
  sunRes: number; sunF: number[]; treeCount: number;
  meshCount: number;
  heroPartOffset: number;
  accel: { heroByMesh: Map<number, number[]>; boxes: Float32Array; treeOffsets: number[][] };
  nodeData: { triBase: number[]; triCount: number[]; t: Float32Array };
  slotData: Array<{ list: Uint32Array; draws: Draw[] }>;
  extT: Float32Array;
  verts: GPUBuffer; instances: GPUBuffer; globalsBuf: GPUBuffer;
  leafCfgU: GPUBuffer; leafCfgF: GPUBuffer; visMeta: GPUBuffer; woodLodX: GPUBuffer;
  rankTex: GPUTexture; visTex: GPUTexture;
  cameraSrc: string; visShader: string;
  sunViewProj: (centre: number[], radius: number, sun: number[]) => Float32Array;
  result: Record<string, unknown>;
}

export interface RasterPasses {
  bVisCfg: GPUBuffer; bVisWH: GPUBuffer; bFade: GPUBuffer; bTreeFade: GPUBuffer; bSlotTree: GPUBuffer;
  sunShadowTex: GPUTexture | undefined; bSunVP: GPUBuffer | undefined;
  list: Uint32Array; treeShadowDraws: Draw[][];
  bPlanes: GPUBuffer | null; bCountsCull: GPUBuffer | null;
  cullGroups: number; cullTrisPerInst: number[];
  rasterEncode: ((enc: GPUCommandEncoder, tw?: GPURenderPassTimestampWrites) => void) | undefined;
  shadowEncode: ((enc: GPUCommandEncoder, tw?: GPURenderPassTimestampWrites) => void) | undefined;
  passCounts: { vis: { calls: number; instances: number; tris: number };
    shadow: { calls: number; instances: number; tris: number }; submitted: number; afterCull: number } | null;
}

export function buildRasterPasses(o: RasterOptions): RasterPasses {
  const d = o.device;
  const uni = (init: ArrayBufferView): GPUBuffer =>
    d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }) as GPUBuffer;
  const bVisCfg = uni(new Float32Array([o.heroPartOffset, 0, 0, 0]));
  const bVisWH = uni(new Float32Array([o.renderW, o.renderH, Math.max(1, o.woodLod?.groups.length ?? 1), 0]));
  const fadeInit = fadeUniform(1, 0, o.nanite, o.origVertCount / 3);
  const bFade = uni(fadeInit);
  // MS2F: array<vec4f,4> = 64 B. First vec4 keeps the old [0,0,1,0] init bit-for-bit.
  const bTreeFade = d.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }) as GPUBuffer;
  const bSlotTree = uni(new Uint32Array([o.slot ? 2 : 0xffffffff, 0, 0, 0]));
  d.queue.writeBuffer(bVisCfg, 0, new Float32Array([o.heroPartOffset, 0, 0, 0]));
  d.queue.writeBuffer(bVisWH, 0, new Float32Array([o.renderW, o.renderH, Math.max(1, o.woodLod?.groups.length ?? 1), 0]));
  d.queue.writeBuffer(bFade, 0, fadeInit.buffer as ArrayBuffer);
  const tfInit = new Float32Array(16); tfInit[2] = 1;
  d.queue.writeBuffer(bTreeFade, 0, tfInit);
  d.queue.writeBuffer(bSlotTree, 0, new Uint32Array([o.slot ? 2 : 0xffffffff, 0, 0, 0]));
  const hero = o.raster ? createHeroRaster({ device: d, makeBuffer: o.makeBuffer,
    width: o.renderW, height: o.renderH, slot: o.slot,
    heroByMesh: o.accel.heroByMesh, treeCount: o.accel.treeOffsets.length, slotData: o.slotData,
    triBase: o.nodeData.triBase, triCount: o.nodeData.triCount, triData: o.nodeData.t,
    woodLod: o.woodLod as never, origVertCount: o.origVertCount, meshCount: o.meshCount,
    extVerts: o.extT.length / 4, verts: o.verts, instances: o.instances, globals: o.globalsBuf,
    visCfg: bVisCfg, visWH: bVisWH, fade: bFade, treeFade: bTreeFade, slotTree: bSlotTree,
    leafCfgU: o.leafCfgU, leafCfgF: o.leafCfgF, leafCam: o.globalsBuf,
    visMeta: o.visMeta, woodLodX: o.woodLodX, rankTex: o.rankTex,
    visTex: o.visTex, cameraSrc: o.cameraSrc, visShader: o.visShader, noShadowMap: o.noShadowMap }) : null;
  const out: RasterPasses = { bVisCfg, bVisWH, bFade, bTreeFade, bSlotTree,
    sunShadowTex: undefined, bSunVP: undefined,
    list: hero ? hero.list : new Uint32Array(0), treeShadowDraws: hero ? hero.treeShadowDraws : [],
    bPlanes: hero ? hero.planesBuffer : null, bCountsCull: hero ? hero.countsBuffer : null,
    cullGroups: hero ? hero.cullGroups : 0, cullTrisPerInst: hero ? hero.cullTrisPerInst : [],
    rasterEncode: hero ? hero.encode : undefined, shadowEncode: undefined,
    passCounts: hero ? hero.passCounts : null };
  if (out.passCounts) o.result.passCounts = out.passCounts;
  if (o.raster && o.sunRes > 1) {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const list of o.accel.heroByMesh.values()) for (const ix of list) {
      const off = ix * 8;
      for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k]!, o.accel.boxes[off + k]!); mx[k] = Math.max(mx[k]!, o.accel.boxes[off + 4 + k]!); }
    }
    const centre = mn.map((v, k) => (v + mx[k]!) * 0.5);
    const radius = Math.max(8, Math.hypot(mx[0]! - mn[0]!, mx[1]! - mn[1]!, mx[2]! - mn[2]!) * 0.75);
    const az = o.sunF[0]! * Math.PI / 180, el = o.sunF[1]! * Math.PI / 180;
    const sun = [Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)];
    const l = Math.hypot(...sun) || 1;
    const dir = sun.map((v) => v / l);
    const shadow = createSunShadow({ device: d, resolution: o.sunRes, treeCount: o.treeCount,
      heroBoxes: o.accel.boxes, sun: dir, viewProj: o.sunViewProj(centre, radius, dir),
      verts: o.verts, instances: o.instances, list: out.list, draws: out.treeShadowDraws });
    out.sunShadowTex = shadow.texture; out.bSunVP = shadow.vpBuffer;
    out.shadowEncode = shadow.encode;
    void shadow.slotBuffer;
  }
  return out;
}
