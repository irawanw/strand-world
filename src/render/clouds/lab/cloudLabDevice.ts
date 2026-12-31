/* cloudLabDevice.ts - backend contract for the Cloud Lab sky-cloud layer.
 * Purpose: let CloudLabSystem (cloudLabSystem.ts) own the backend-neutral bake
 * policy, camera-relative trace timing and shared-U publishing while the WebGL2
 * device (cloudLabGlDevice.ts) and the raw WebGPU compute device
 * (cloudLabWebGpu.ts) each implement the same four operations.
 * Inputs: cells.dat bytes, form bytes, Cloud Lab common/trace parameter blocks.
 * Outputs: `texture` is the sampled upper-hemisphere equirect RGBA map (WebGL:
 * RenderTarget texture; WebGPU: StorageTexture) that becomes U.uCloudLabTex.
 * Invariants: trace() writes only the requested cloud-map row band (never
 * clears on a partial band); setCells() runs once before any bake/trace;
 * dispose() releases every backend GPU resource. */
import type * as THREE from 'three';
import type { CloudLabCommon, CloudLabTrace } from './cloudLabGpu';

export interface CloudLabDevice {
  readonly texture: THREE.Texture;
  setCells(cells: Uint8Array): void;
  /** A3: upload the tileable 3D detail volume (Worley fBm) once at boot. */
  setDetail(data: Uint8Array): void;
  setForm(data: Uint8Array): void;
  bakeField(common: CloudLabCommon): void;
  bakeLight(common: CloudLabCommon): void;
  trace(p: CloudLabTrace): void;
  dispose(): void;
}
