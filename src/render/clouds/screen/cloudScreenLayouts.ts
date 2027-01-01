/* cloudScreenLayouts.ts - explicit WebGPU layouts and storage textures for the screen cloud passes.
 * Purpose: one place for the bind-group layouts of webgpuScreen.wgsl (trace, bindings 0..13),
 * webgpuRecon.wgsl (reconstruct, 0..8) and webgpuApply.wgsl (full-res upsample, 0..5), plus the
 * StorageTexture factory shared by CloudScreenWebGpu and CloudScreenApply.
 * Inputs: the GPUDevice and a WebGPURenderer (StorageTexture allocation via initTexture).
 * Outputs: traceLayout/reconLayout/applyLayout -> GPUBindGroupLayout; makeScreenStorage -> StorageTexture.
 * Invariants: entries match the WGSL binding declarations in lockstep; every storage texture is
 * write-only with an explicit format; r32float textures use NearestFilter (unfilterable format).
 * How to change safely: edit the WGSL binding indices and the matching layout function together. */
import * as THREE from 'three';
import { StorageTexture } from 'three/webgpu';
import type { WebGPURenderer } from 'three/webgpu';
import type { CloudScreenResources } from './cloudScreenWebGpu';

const C = GPUShaderStage.COMPUTE;

function uni(binding: number): GPUBindGroupLayoutEntry {
  return { binding, visibility: C, buffer: { type: 'uniform' } };
}
function t3d(binding: number): GPUBindGroupLayoutEntry {
  return { binding, visibility: C, texture: { sampleType: 'float', viewDimension: '3d' } };
}
function t2d(binding: number): GPUBindGroupLayoutEntry {
  return { binding, visibility: C, texture: { sampleType: 'float', viewDimension: '2d' } };
}
function t2dUnf(binding: number): GPUBindGroupLayoutEntry {
  return { binding, visibility: C, texture: { sampleType: 'unfilterable-float', viewDimension: '2d' } };
}
function smp(binding: number): GPUBindGroupLayoutEntry {
  return { binding, visibility: C, sampler: { type: 'filtering' } };
}
function depthMs(binding: number): GPUBindGroupLayoutEntry {
  return {
    binding, visibility: C,
    texture: { sampleType: 'depth', viewDimension: '2d', multisampled: true }
  };
}
function store(binding: number, format: GPUTextureFormat): GPUBindGroupLayoutEntry {
  return {
    binding, visibility: C,
    storageTexture: { access: 'write-only', format, viewDimension: '2d' }
  };
}
function stor(binding: number): GPUBindGroupLayoutEntry {
  return { binding, visibility: C, buffer: { type: 'storage' } };
}
function storRo(binding: number): GPUBindGroupLayoutEntry {
  return { binding, visibility: C, buffer: { type: 'read-only-storage' } };
}

/** Trace pass: volumes 1..8, cloud colour 9, trace block 10, depth 11, cloud Z 12, Screen 13,
 * detail volume 14 + sampler 15 (A3). */
export function traceLayout(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    entries: [
      uni(0), t3d(1), smp(2), t3d(3), smp(4), t3d(5), smp(6), t3d(7), smp(8),
      store(9, 'rgba16float'), uni(10), depthMs(11), store(12, 'rg32float'), uni(13),
      t3d(14), smp(15),
    ]
  });
}

/** Reconstruct pass: Screen 0, depth 1, cur color/Z 2..3, history color/Z 4..5, out 6..7, rayLim 8.
 * History Z (5) and outZ (7) are rgba32float: x = cloud z km, y = rayLim km, z = count n. */
export function reconLayout(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    entries: [
      uni(0), depthMs(1), t2d(2), t2dUnf(3), t2d(4), t2dUnf(5),
      store(6, 'rgba16float'), store(7, 'rgba32float'), store(8, 'r32float'),
    ]
  });
}

/** A4 compact pass: Screen 0, reconCol 1, rayLim 2, counter/list/dispatch 3..5, clear mask 6. */
export function edgeCompactLayout(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    entries: [uni(0), t2d(1), t2d(2), stor(3), stor(4), stor(5), store(6, 'r32float')]
  });
}

/** A4 full-res edge trace: traceLayout 0..15 + edgeList 16, edgeFull 17, edgeMask 18. */
export function edgeTraceLayout(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    entries: [
      uni(0), t3d(1), smp(2), t3d(3), smp(4), t3d(5), smp(6), t3d(7), smp(8),
      store(9, 'rgba16float'), uni(10), depthMs(11), store(12, 'rg32float'), uni(13),
      t3d(14), smp(15), storRo(16), store(17, 'rgba16float'), store(18, 'r32float'),
    ]
  });
}

/** Apply pass: Apply block 0, depth 1, half cloud color 2, half rayLim 3,
 * full output 4, half recon Z (x=cloud z km, y=rayLim km, w=entry km) 5,
 * equirect Cloud Lab map 6 + sampler 7 (leaf-gap sky fallback), A4 edgeFull 8
 * + edgeMask 9. */
export function applyLayout(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    entries: [
      uni(0), depthMs(1), t2d(2), t2d(3), store(4, 'rgba16float'),
      t2dUnf(5), t2d(6), smp(7), t2d(8), t2d(9), store(10, 'rgba16float'), uni(11), t2d(13), t2d(14), smp(15), t2d(16), t3d(17), smp(18)
    ]
  });
}

/** Haze horizon ring pass (webgpuApply.wgsl `ring`): uApply, cloud map + sampler, uTrace, ring out. */
export function ringLayout(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    entries: [uni(0), t2d(6), smp(7), uni(11), store(12, 'rgba16float')]
  });
}

/** Shared 0..15 entries for the screen trace and A4 edge trace bind groups. */
export function traceVolumeEntries(res: CloudScreenResources, screenBuf: GPUBuffer,
  depthGpu: GPUTexture, colGpu: GPUTexture, zGpu: GPUTexture): GPUBindGroupEntry[] {
  const view = (t: GPUTexture): GPUTextureView => t.createView();
  return [
    { binding: 0, resource: { buffer: res.commonBuf } },
    { binding: 1, resource: res.cellsTex.createView({ dimension: '3d' }) },
    { binding: 2, resource: res.cellsSamp },
    { binding: 3, resource: res.formTex.createView({ dimension: '3d' }) },
    { binding: 4, resource: res.formSamp },
    { binding: 5, resource: res.fieldTex.createView({ dimension: '3d' }) },
    { binding: 6, resource: res.mipSamp },
    { binding: 7, resource: res.lightTex.createView({ dimension: '3d' }) },
    { binding: 8, resource: res.mipSamp },
    { binding: 9, resource: view(colGpu) },
    { binding: 10, resource: { buffer: res.traceBuf } },
    { binding: 11, resource: view(depthGpu) },
    { binding: 12, resource: view(zGpu) },
    { binding: 13, resource: { buffer: screenBuf } },
    { binding: 14, resource: res.detailTex.createView({ dimension: '3d' }) },
    { binding: 15, resource: res.detailSamp },
  ];
}

/** A 2D write-only StorageTexture uploaded through three's backend so it can be sampled later. */
export function makeScreenStorage(
  renderer: WebGPURenderer,
  w: number, h: number,
  type: THREE.TextureDataType,
  format: THREE.PixelFormat,
  filter: THREE.MagnificationTextureFilter,
  label: string
): StorageTexture {
  const tex = new StorageTexture(w, h);
  tex.name = label;
  tex.type = type;
  tex.format = format;
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = filter;
  tex.magFilter = filter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  renderer.initTexture(tex);
  return tex;
}
