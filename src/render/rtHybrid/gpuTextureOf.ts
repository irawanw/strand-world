/* gpuTextureOf.ts — R4 spike (playbook §7): the one place that reaches into three's WebGPU
 * backend to get a GPUTexture / GPUDevice. Inputs: a WebGPURenderer and a THREE.Texture that three
 * has already uploaded. Outputs: the native GPUTexture (or the device). Invariants: three r0.186.1
 * internals (T34) — the `backend.get(tex).texture` shape and `backend.device` are version-pinned;
 * a revision change warns instead of failing silently. How to change safely: re-read three's
 * `WebGPUBackend` when REVISION changes, then update BOTH helpers here and nowhere else. */
import { REVISION } from 'three';
import type * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';

interface BackendGlance {
  get(tex: THREE.Texture): { texture?: GPUTexture } | null;
  device: GPUDevice;
}

function backendOf(renderer: WebGPURenderer): BackendGlance {
  if (REVISION !== '186') console.warn('[RT] three revision changed: re-check gpuTextureOf');
  return renderer.backend as unknown as BackendGlance;
}

/** The GPUTexture behind a three Texture. Throws if three has not uploaded it yet — callers must
 *  render at least one frame with the texture attached before asking. */
export function gpuTextureOf(renderer: WebGPURenderer, tex: THREE.Texture): GPUTexture {
  const data = backendOf(renderer).get(tex);
  if (!data?.texture) throw new Error('[RT] texture not yet uploaded: render one frame first');
  return data.texture;
}

/** three's WebGPU device. Our submits after three's are ordered on this same queue. */
export function gpuDeviceOf(renderer: WebGPURenderer): GPUDevice {
  return backendOf(renderer).device;
}
