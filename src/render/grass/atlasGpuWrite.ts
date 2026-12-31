/* atlasGpuWrite.ts - WebGPU row writes for the paired grass atlas (atlasUpload.ts).
 * Purpose: three's WebGPU backend ignores a texture's updateRanges and re-uploads the WHOLE
 *   DataTexture on needsUpdate: two 459x459 RGBA16F atlases = 3.3 MB on every 2 m grass
 *   rebuild. Measured 12-29 on the 3060 walking at spawn (slowcall.mjs): those two
 *   writeTexture calls took 20-50 ms each and stalled every other queue write behind them
 *   (368-byte uniform writes 8-16 ms) - the periodic 80-220 ms walk hitch.
 * Inputs: the renderer. Outputs: a writer (texture, firstRow, rows) -> true when the rows went
 *   straight to the texture's GPU copy, false when there is none yet (the caller then does
 *   the full needsUpdate upload); null on a non-WebGPU backend.
 * Invariants: only for textures three already uploaded once (the GPU texture exists and holds
 *   every texel); level 0 only (the atlas has no mips); no flipY (DataTexture default).
 * How to change safely: keep the format/stride in step with grassAtlas.ts (RGBA16F = 8 B/texel). */
import type * as THREE from 'three';

export type AtlasRowWriter = (tex: THREE.DataTexture, firstRow: number, rows: number) => boolean;

interface GpuBackendLike {
  isWebGPUBackend?: boolean;
  device?: GPUDevice;
  get(o: object): { texture?: GPUTexture } | undefined;
}

export function makeAtlasRowWriter(renderer: unknown): AtlasRowWriter | null {
  const be = (renderer as { backend?: GpuBackendLike }).backend;
  if (be?.isWebGPUBackend !== true || !be.device) return null;
  const device = be.device;
  return (tex, firstRow, rows) => {
    const gpu = be.get(tex)?.texture;
    const img = tex.image as { data: Uint16Array; width: number; height: number };
    if (!gpu || gpu.width !== img.width || gpu.height !== img.height) return false;
    const bytesPerRow = img.width * 4 * 2;
    device.queue.writeTexture(
      { texture: gpu, origin: { x: 0, y: firstRow, z: 0 } },
      img.data.buffer as ArrayBuffer,
      { offset: img.data.byteOffset + firstRow * bytesPerRow, bytesPerRow, rowsPerImage: rows },
      { width: img.width, height: rows, depthOrArrayLayers: 1 }
    );
    return true;
  };
}
