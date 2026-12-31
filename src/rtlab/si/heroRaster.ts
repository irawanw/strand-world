// heroRaster.ts - R3i: hero mesh vis pass, split by job: draw lists, cull spheres, GPU pipes,
// and the thin orchestrator. All outputs also feed the baked sun shadow map and the HUD.
// Invariants: one cull group per draw, firstInstance carries the tree offset, cull planes come
// from camera.ts, and the same impostor shader stages get the same constants.

import { cfg } from './siConfig';
import { slotInstSrc } from './slotShader';

/** K=1 keeps the original single-copy cull (and its exact bind layout) for the bit-exact gate. */
const MULTI = cfg.FSLOT_K > 1;

export type Draw = [number, number, number, number]; // vertexCount, instanceCount, firstVertex, firstInstance

export interface HeroRasterOptions {
  device: GPUDevice;
  makeBuffer: (data: ArrayBufferView, usage: GPUBufferUsageFlags) => GPUBuffer;
  width: number; height: number; slot: boolean;
  heroByMesh: Map<number, number[]>; treeCount: number;
  slotData: Array<{ list: Uint32Array; draws: Draw[] }>;
  triBase: number[]; triCount: number[]; triData: Float32Array;
  woodLod: { tris: Float32Array } | null; origVertCount: number;
  meshCount: number; extVerts: number;
  verts: GPUBuffer; instances: GPUBuffer; globals: GPUBuffer;
  visCfg: GPUBuffer; visWH: GPUBuffer; fade: GPUBuffer; treeFade: GPUBuffer; slotTree: GPUBuffer;
  leafCfgU: GPUBuffer; leafCfgF: GPUBuffer; leafCam: GPUBuffer;
  visMeta: GPUBuffer; woodLodX: GPUBuffer; rankTex: GPUTexture;
  visTex: GPUTexture; cameraSrc: string; visShader: string; noShadowMap: boolean;
}

export interface HeroRaster {
  list: Uint32Array; treeShadowDraws: Draw[][];
  planesBuffer: GPUBuffer; countsBuffer: GPUBuffer;
  cullGroups: number; cullTrisPerInst: number[];
  encode: (enc: GPUCommandEncoder, tw?: GPURenderPassTimestampWrites) => void;
  passCounts: { vis: { calls: number; instances: number; tris: number };
    shadow: { calls: number; instances: number; tris: number }; submitted: number; afterCull: number };
}

/** Concatenate the ordered-triangle instance rows into one list + per-draw / per-tree draws. */
function buildDraws(o: HeroRasterOptions): { list: Uint32Array; draws: Draw[]; treeShadowDraws: Draw[][] } {
  const groups = o.slot ? [...o.heroByMesh.entries()].sort((a, b) => a[0] - b[0])
    : [...o.heroByMesh.entries()];
  const list = o.slot ? Uint32Array.from(o.slotData.reduce((a, s) => a.concat([...s.list]), [] as number[]))
    : new Uint32Array(groups.reduce((n, [, l]) => n + l.length, 0));
  const draws: Draw[] = [], treeShadowDraws: Draw[][] = [];
  let lo = 0;
  const woodBase = o.triBase[2]! * 3;
  const lodDraw = (dr: Draw): Draw =>
    o.woodLod && dr[2] === woodBase ? [o.woodLod.tris.length / 4, dr[1], o.origVertCount, dr[3]] : dr;
  if (o.slot) {
    for (let ti = 0; ti < o.slotData.length; ti++) {
      const td: Draw[] = [];
      for (const dr0 of o.slotData[ti]!.draws) {
        const dr = lodDraw(dr0), gdr: Draw = [dr[0], dr[1], dr[2], lo];
        draws.push(gdr); td.push(gdr); lo += dr[1];
      }
      treeShadowDraws.push(td);
    }
    let q0 = 0; for (const sd of o.slotData) { list.set(sd.list, q0); q0 += sd.list.length; }
  } else {
    for (const [mesh, l] of groups) {
      const dr = lodDraw([o.triCount[mesh]! * 3, l.length, o.triBase[mesh]! * 3, lo]);
      list.set(l, lo); draws.push([dr[0], dr[1], dr[2], lo]); lo += l.length;
    }
    for (let ti = 0; ti < o.treeCount; ti++) treeShadowDraws.push(draws.slice());
  }
  return { list, draws, treeShadowDraws };
}

/** Per-mesh local bounding spheres from the ordered triangle vertices (cull radius). */
function buildSpheres(o: HeroRasterOptions): Float32Array {
  const spheres = new Float32Array(o.meshCount * 4);
  for (let m = 0; m < o.meshCount; m++) {
    const b = o.triBase[m]!, n = o.triCount[m]!;
    let a = Infinity, c = Infinity, e = Infinity, f = -Infinity, g = -Infinity, h = -Infinity;
    for (let v = b * 3; v < (b + n) * 3; v++) {
      const i = v * 4;
      a = Math.min(a, o.triData[i]!); c = Math.min(c, o.triData[i + 1]!); e = Math.min(e, o.triData[i + 2]!);
      f = Math.max(f, o.triData[i]!); g = Math.max(g, o.triData[i + 1]!); h = Math.max(h, o.triData[i + 2]!);
    }
    const p = [(a + f) / 2, (c + g) / 2, (e + h) / 2];
    spheres.set([p[0]!, p[1]!, p[2]!, Math.hypot(f - p[0]!, g - p[1]!, h - p[2]!)], m * 4);
  }
  return spheres;
}

export function createHeroRaster(o: HeroRasterOptions): HeroRaster {
  const d = o.device, mk = o.makeBuffer;
  const K = cfg.FSLOT_K; // MS2F.2: one cull/raster copy per slot copy; K=1 is the old path.
  const { list, draws, treeShadowDraws } = buildDraws(o);
  if (list.length + 1 >= 1 << 28) console.error('[MS2F] instance list overflows the 4-bit copy field');
  const spheres = buildSpheres(o);
  const bList = mk(list, GPUBufferUsage.STORAGE), bSpheres = mk(spheres, GPUBufferUsage.STORAGE);
  const nGroups = draws.length, totalGroups = nGroups * K;
  // Draw-major: g = draw*K + copy. The cull finds `draw*K` for copy 0 and adds `copy`.
  const groupInfo = new Uint32Array(totalGroups * 2);
  for (let gi = 0; gi < nGroups; gi++) for (let c = 0; c < K; c++) {
    const g = gi * K + c;
    groupInfo[g * 2] = draws[gi]![3]! + c * list.length; // culled[] is segmented per copy
    groupInfo[g * 2 + 1] = draws[gi]![1]!;
  }
  const bGroupInfo = mk(groupInfo, GPUBufferUsage.STORAGE);
  const bCulled = d.createBuffer({ size: Math.max(4, list.byteLength * K), usage: GPUBufferUsage.STORAGE });
  const countsBuffer = d.createBuffer({ size: Math.max(4, totalGroups * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  const bArgs = d.createBuffer({ size: totalGroups * 20,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  const hasFirst = d.features.has('indirect-first-instance');
  for (let gi = 0; gi < nGroups; gi++) for (let c = 0; c < K; c++) {
    const g = gi * K + c, dr = draws[gi]!;
    // MS2F.2b: culled[] is segmented per copy, so copy c must start at dr[3] + c*list.length.
    // Using dr[3] for every copy drew copy 0's segment: the copy's mesh vanished while its
    // impostor was still dropped by slotMeshCovers -> the user saw a missing tree.
    const first = dr[3]! + c * list.length;
    if (!hasFirst && first !== 0) console.error('[SI] indirect-first-instance missing: raster group', g);
    d.queue.writeBuffer(bArgs, g * 20, new Uint32Array([dr[0], dr[1], dr[2], 0, hasFirst ? first : 0]));
  }
  const planesBuffer = d.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const cullTrisPerInst = Array.from({ length: totalGroups }, (_, g) => draws[(g / K) | 0]![0] / 3);
  const visIdx = new Uint32Array(o.extVerts); for (let i = 0; i < o.extVerts; i++) visIdx[i] = i;
  const bVisIdx = mk(visIdx, GPUBufferUsage.INDEX);
  const realTris = draws.reduce((n, dr) => n + (dr[0] / 3) * dr[1], 0);
  console.error('[SI] real tris drawn (no cull)', realTris);
  const pipes = buildPipes(o, bCulled, bList, bSpheres, bGroupInfo, planesBuffer, countsBuffer, bArgs);
  const encode = (enc: GPUCommandEncoder, tw?: GPURenderPassTimestampWrites): void => {
    const cp = enc.beginComputePass();
    cp.setPipeline(pipes.cullPipe); cp.setBindGroup(0, pipes.cullBg);
    cp.dispatchWorkgroups(Math.ceil((list.length * K) / 64)); cp.end();
    const cp2 = enc.beginComputePass();
    cp2.setPipeline(pipes.argsPipe); cp2.setBindGroup(0, pipes.argsBg);
    cp2.dispatchWorkgroups(totalGroups); cp2.end();
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: o.visTex.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
      depthStencilAttachment: { view: pipes.depth.createView(), depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 },
      ...(tw ? { timestampWrites: tw } : {}) });
    rp.setPipeline(pipes.rpipe); rp.setBindGroup(0, pipes.rbg);
    rp.setIndexBuffer(bVisIdx, 'uint32');
    for (let g = 0; g < totalGroups; g++) rp.drawIndexedIndirect(bArgs, g * 20);
    rp.end();
  };
  const inst = draws.reduce((n, dr) => n + dr[1], 0);
  const passCounts = { vis: { calls: totalGroups, instances: inst * K, tris: realTris * K },
    shadow: { calls: o.noShadowMap ? 0 : nGroups, instances: o.noShadowMap ? 0 : inst, tris: o.noShadowMap ? 0 : realTris },
    submitted: inst * K, afterCull: 0 };
  console.error('[SI] pass counts', JSON.stringify(passCounts));
  console.error('[SI] raster hero draws', JSON.stringify(draws), 'K', K);
  return { list, treeShadowDraws, planesBuffer, countsBuffer, cullGroups: totalGroups, cullTrisPerInst, encode, passCounts };
}

/** The vis / cull / args pipelines and their bind groups. */
function buildPipes(o: HeroRasterOptions, bCulled: GPUBuffer, bList: GPUBuffer, bSpheres: GPUBuffer,
  bGroupInfo: GPUBuffer, bPlanes: GPUBuffer, bCounts: GPUBuffer, bArgs: GPUBuffer) {
  const d = o.device;
  const depth = d.createTexture({ size: [o.width, o.height], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT });
  const si = slotInstSrc(cfg.FSLOT_K * 4);
  const rmod = d.createShaderModule({ code: o.cameraSrc + '\n' + si + '\n' + o.visShader });
  const rpipe = d.createRenderPipeline({ layout: 'auto', vertex: { module: rmod, entryPoint: 'vs' },
    fragment: { module: rmod, entryPoint: 'fs', targets: [{ format: 'rg32uint' }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' } });
  const rbg = d.createBindGroup({ layout: rpipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: o.verts } }, { binding: 1, resource: { buffer: o.instances } },
    { binding: 2, resource: { buffer: bCulled } }, { binding: 3, resource: { buffer: o.globals } },
    { binding: 4, resource: { buffer: o.visCfg } }, { binding: 5, resource: { buffer: o.visWH } },
    { binding: 6, resource: { buffer: o.fade } }, { binding: 7, resource: o.rankTex.createView() },
    { binding: 8, resource: { buffer: o.leafCfgU } }, { binding: 9, resource: { buffer: o.leafCfgF } },
    { binding: 10, resource: { buffer: o.visMeta } }, { binding: 11, resource: { buffer: o.woodLodX } },
    { binding: 12, resource: { buffer: o.treeFade } }] });
  const cullMod = d.createShaderModule({ code: HERO_CULL_WGSL + '\n' + si });
  const cullPipe = d.createComputePipeline({ layout: 'auto', compute: { module: cullMod, entryPoint: 'main' } });
  const cullBg = d.createBindGroup({ layout: cullPipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: o.instances } }, { binding: 1, resource: { buffer: bList } },
    { binding: 2, resource: { buffer: bSpheres } }, { binding: 3, resource: { buffer: bGroupInfo } },
    { binding: 4, resource: { buffer: bPlanes } }, { binding: 5, resource: { buffer: bCulled } },
    { binding: 6, resource: { buffer: bCounts } },
    { binding: 7, resource: o.rankTex.createView() }, { binding: 9, resource: { buffer: o.leafCfgU } },
    { binding: 10, resource: { buffer: o.leafCfgF } }, { binding: 11, resource: { buffer: o.leafCam } },
    ...(MULTI ? [{ binding: 12, resource: { buffer: o.treeFade } }] : []),
    ...(MULTI ? [] : [{ binding: 8, resource: { buffer: o.slotTree } }])] });
  const argsMod = d.createShaderModule({ code: `
@group(0) @binding(0) var<storage,read_write> counts: array<atomic<u32>>;
@group(0) @binding(1) var<storage,read_write> args: array<u32>;
@compute @workgroup_size(1) fn main(@builtin(global_invocation_id) gid: vec3u) { args[gid.x*5u + 1u] = atomicLoad(&counts[gid.x]); }` });
  const argsPipe = d.createComputePipeline({ layout: 'auto', compute: { module: argsMod, entryPoint: 'main' } });
  const argsBg = d.createBindGroup({ layout: argsPipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: bCounts } }, { binding: 1, resource: { buffer: bArgs } }] });
  return { depth, rpipe, rbg, cullPipe, cullBg, argsPipe, argsBg };
}

const HERO_CULL_WGSL = `
// MS2F.2: COPY_N cull/raster copies of the same draw list; copy c writes into culled[c*L ..].
const COPY_N: u32 = ${cfg.FSLOT_K}u;
struct Inst { wto: mat4x4f, otw: mat4x4f, mi: vec4u };
@group(0) @binding(0) var<storage,read> instances: array<Inst>;
@group(0) @binding(1) var<storage,read> list: array<u32>;
@group(0) @binding(2) var<storage,read> spheres: array<vec4f>;
@group(0) @binding(3) var<storage,read> gi: array<u32>;
@group(0) @binding(4) var<uniform> planes: array<vec4f, 6>;
@group(0) @binding(5) var<storage,read_write> culled: array<u32>;
@group(0) @binding(6) var<storage,read_write> counts: array<atomic<u32>>;
${MULTI ? '' : '@group(0) @binding(8) var<uniform> slotTree: vec4u;'}
@group(0) @binding(7) var rankTex: texture_2d<u32>;
@group(0) @binding(9) var<uniform> leafCfgU: vec4u;
@group(0) @binding(10) var<uniform> leafCfgF: vec4f;
@group(0) @binding(11) var<uniform> leafCam: vec4f;
${MULTI ? '@group(0) @binding(12) var<uniform> treeFade: array<vec4f, 4>;\nfn treeFadeAt(s: u32) -> f32 { return treeFade[s >> 2u][s & 3u]; }' : ''}
fn leafScale(rank: u32, d: f32) -> f32 {
  if (rank >= 0xffffffffu) { return 1.0; }
  var lam: f32;
  if (leafCfgU.x != 0xffffffffu) { lam = f32(leafCfgU.x); }
  else { lam = clamp(log2(max(d, 1e-4) * 0.25), 0.0, 4.0); }
  let k0 = u32(floor(lam));
  let f = lam - f32(k0);
  let b = sqrt(exp2(f32(k0 + 1u)) / (1.0 + (1.0 - f) * (1.0 - f)));
  if (rank < k0) { return 0.0; }
  if (rank == k0) { let s = b * (1.0 - f); return select(0.0, s, s >= 0.01); }
  return b;
}
fn leafRank(ix: u32, tex: texture_2d<u32>, tw: u32) -> u32 {
  return textureLoad(tex, vec2i(i32(ix % tw), i32(ix / tw)), 0).x;
}
fn leafScaledPos(p: vec3f, centre: vec3f, s: f32) -> vec3f { return centre + s * (p - centre); }
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid: vec3u) {
  let L = arrayLength(&list);
  let copy = gid.x / L; if (copy >= COPY_N) { return; }
  let ii = gid.x % L;
  // Full group search (the old k<8u cap was the C1.4c hang). gi is draw-major, so the copy-0
  // match k = draw*COPY_N and the group of this copy is k + copy.
  var g = 0u; let ng = arrayLength(&gi) / 2u;
  for (var k = 0u; k < ng; k = k + 1u) { let st = gi[k*2u]; let cn = gi[k*2u+1u]; if (ii >= st && ii < st + cn) { g = k + copy; } }
  let ix = list[ii]; let variant = instances[ix].mi.z; let inst = slottedInst(instances[ix], copy);
  // Copies beyond 0 are skipped while their slot is unused or its own fade is zero;
  // the vec4u active mask only covers copy 0, so K=1 keeps its original gate.
  ${MULTI ? 'let s = copy * 4u + min(variant, 3u);\n  if (slotRow(s).mi.y == 0u || treeFadeAt(s) <= 0.0) { return; }'
          : 'if ((slotTree.x & (1u << inst.mi.z)) == 0u) { return; }'}
  if (inst.mi.y == leafCfgU.y) {
    let cw = (inst.otw * vec4f(leafCfgF.xyz, 1.0)).xyz;
    let dl = select(distance(leafCam.xyz, cw) + leafCfgF.w, leafCfgF.w, leafCfgU.w != 0u);
    if (leafScale(leafRank(ix, rankTex, leafCfgU.z), dl) <= 0.0) { return; }
  }
  let sph = spheres[inst.mi.y];
  let c = (inst.otw * vec4f(sph.xyz, 1.0)).xyz;
  let sc = max(length(inst.otw[0].xyz), max(length(inst.otw[1].xyz), length(inst.otw[2].xyz)));
  let r = sph.w * sc;
  var inside = true;
  for (var k = 0u; k < 6u; k = k + 1u) { if (dot(planes[k], vec4f(c, 1.0)) < -r) { inside = false; } }
  if (inside) { let slot = atomicAdd(&counts[g], 1u); culled[gi[g*2u] + slot] = ix | (copy << 28u); }
}`;
