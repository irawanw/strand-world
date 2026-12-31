/* seaOcclusionWebGpu.ts - WebGPU twin of seaOcclusion.ts's conservative
 * "no sea pixel survived" verdict.
 * PORT EDITS: WebGL2 ANY_SAMPLES_PASSED queries -> three r186's
 *   `mesh.occlusionTest = true` + `renderer.isOccluded(mesh)` (the query is
 *   issued on the mesh's main-pass draw and resolved by the backend at submit,
 *   so reading the previous frame's verdict never blocks). The issued-query ring
 *   is replaced by an `armed` latch: the verdict is unknown until the owner has
 *   armed one main-pass draw, then every result refreshes it. LATENCY is handled
 *   by three's mapAsync resolve; the 11-06 stale-verdict reset stays in the
 *   shared caller (waterSurface.step), unchanged. No threshold differs: only a
 *   proven 0-sample occlusion hides the sea.
 * How to change safely: keep arm() paired with the main render (after the two
 * offscreen passes) and never set the verdict from an unarmed frame. */
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import type { SeaOcclusionHandle } from './seaOcclusion';

export class SeaOcclusionWebGpu implements SeaOcclusionHandle {
  private armed = false;
  private provenHidden = false;

  constructor(
    private readonly renderer: WebGPURenderer,
    private readonly mesh: THREE.Mesh
  ) {
    mesh.occlusionTest = true;
  }

  /** Allow the NEXT main draw to carry three's occlusion query. */
  arm(): void {
    this.armed = true;
  }

  /** Read the resolved verdict of the armed draw. Conservative: unknown or
   *  unarmed means visible, so an offscreen drawing can never blank the sea. */
  visible(): boolean {
    if (!this.armed) return true;
    this.provenHidden = this.renderer.isOccluded(this.mesh) === true;
    return !this.provenHidden;
  }

  reset(): void {
    this.provenHidden = false;
  }

  dispose(): void {
    this.mesh.occlusionTest = false;
    this.armed = false;
    this.provenHidden = false;
  }
}
