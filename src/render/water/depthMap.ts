/* depthMap.ts - the GPU side of the sea's depth window.
 * Purpose: `shaders/lib/sea.glsl`'s `cascadeDamp` needs metres of water under every
 * wave vertex. This owns that texture: it asks `workers/depthPool.ts` for a square
 * window around the camera, uploads it as one R16F texture, and publishes the centre
 * and extent uniforms that go with THOSE BYTES - never a centre that does not match
 * the texture, which is the whole correctness argument of this file.
 * Inputs: the world seed, the elevation window (the DEM, so the depth and the drawn
 * ground are the same surface), the camera position and `WATER_V1.seaLevelM` every
 * frame, and `WATER_V1.depth` (texels, extent, re-bake radius).
 * Outputs: three uniforms (`uDepthTex`, `uDepthCentre`, `uDepthExtent`) plus bake
 * telemetry for `__STRAND.info()`.
 * Invariants: exactly one bake in flight (the pool's fixed key cancels a stale one);
 * while a bake runs the OLD window keeps being sampled with ITS OWN centre, so a
 * camera that moves mid-bake sees a consistent - if eccentric - window, never a mix;
 * the texture starts as one texel of `DEEP_M` so frame 1 is the open-ocean answer
 * rather than garbage or a stall. Nothing here blocks: the bake is ~50 ms off-thread.
 * How to change safely: the format is RedFormat/HalfFloatType (one channel: depth in
 * metres; the outside-window rule lives in the shader, not in a mask channel), so if
 * a second channel is ever needed, change the pack loop and the shader's `.r`
 * together. Re-baking on a sea-level change is what keeps the GUI's "sea level m"
 * slider honest: raise `DEPTH_REBAKE_SEA_M` only if that slider is dragged in a
 * perf-critical capture. */
import * as THREE from 'three';
import { floatToHalf } from '../../core/half';
import { isCancelled } from '../../workers/pool';
import { bakeDepth, createDepthPool } from '../../workers/depthPool';
import type { DepthBake } from '../../workers/depthJob';
import { DEEP_M, needsRebake } from '../../world/depth/depthField';
import type { DemSource } from '../../world/dem/demMap';
import { configureBakedTile } from '../shared/dataTexture';

/** Sea-level move (m) that invalidates a baked window. */
const DEPTH_REBAKE_SEA_M = 0.5;

export interface DepthMapTuning {
  /** Texel edge of the square window. */
  texelN: number;
  /** Window edge length, metres. */
  extentM: number;
  /** Camera move (m) past the baked centre that triggers a re-bake. */
  rebakeM: number;
}

export interface DepthMapUniforms {
  uDepthTex: { value: THREE.Texture };
  uDepthCentre: { value: THREE.Vector2 };
  uDepthExtent: { value: number };
}

export interface DepthMap {
  uniforms: DepthMapUniforms;
  /** Kick a re-bake if the camera (or the sea line) moved; upload what landed. */
  update(camX: number, camZ: number, seaLevelM: number): void;
  /** Telemetry for `__STRAND.info()`. */
  info(): { bakes: number; lastMs: number; pending: boolean; centreX: number; centreZ: number };
  dispose(): void;
}

class DepthMapSystem implements DepthMap {
  readonly uniforms: DepthMapUniforms;

  private readonly pool: ReturnType<typeof createDepthPool>;
  private disposed = false;
  private pending = false;
  private bakes = 0;
  private lastMs = 0;
  // What is in the texture right now. The defaults are the open-ocean answer, which
  // is also what the shader assumes outside the window, so frame 1 is coherent.
  private centreX = 0;
  private centreZ = 0;
  private extentM = 0;
  private texelN = 0;
  private seaLevelM = 0;
  // Frame 1: one texel of the open-ocean depth, which is also what the shader assumes
  // outside the window - so a bake that has not landed yet cannot darken or flatten
  // the near sea, it just leaves it at full wave energy.
  private texture: THREE.DataTexture;

  constructor(
    private readonly seed: number,
    dem: DemSource | null,
    private readonly tuning: () => DepthMapTuning
  ) {
    // Parameter properties land before this line, but NOT before field
    // initializers (ES2022 class fields), so the pool and texture are built here.
    this.pool = createDepthPool(dem);
    this.texture = DepthMapSystem.newTexture(new Uint16Array([floatToHalf(DEEP_M)]), 1);
    this.uniforms = {
      uDepthTex: { value: this.texture },
      uDepthCentre: { value: new THREE.Vector2(0, 0) },
      uDepthExtent: { value: 0 }
    };
  }

  /** One R16F depth texture: one channel, metres of water, no mip chain (the shader
   * samples it with an explicit uv and LINEAR filtering only). */
  private static newTexture(data: Uint16Array, n: number): THREE.DataTexture {
    const t = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.HalfFloatType);
    return configureBakedTile(t);
  }

  private upload(bake: DepthBake): void {
    const packed = new Uint16Array(bake.data.length);
    for (let k = 0; k < bake.data.length; k++) packed[k] = floatToHalf(bake.data[k]!);
    if (bake.n === this.texelN) {
      // Same lattice size: refill in place, so the GL texture object survives.
      (this.texture.image as { data: Uint16Array }).data = packed;
      this.texture.needsUpdate = true;
    } else {
      const next = DepthMapSystem.newTexture(packed, bake.n);
      this.texture.dispose();
      this.texture = next;
      this.uniforms.uDepthTex.value = next;
      this.texelN = bake.n;
    }
    // The uniforms describe THESE bytes: publish them in the same frame as the upload.
    this.centreX = bake.centreX;
    this.centreZ = bake.centreZ;
    this.extentM = bake.extentM;
    this.uniforms.uDepthCentre.value.set(this.centreX, this.centreZ);
    this.uniforms.uDepthExtent.value = this.extentM;
    this.bakes++;
  }

  update(camX: number, camZ: number, sea: number): void {
    if (this.disposed || this.pending) return;
    const t = this.tuning();
    const stale =
      this.texelN === 0 ||
      needsRebake(this.centreX, this.centreZ, camX, camZ, t.rebakeM) ||
      Math.abs(sea - this.seaLevelM) > DEPTH_REBAKE_SEA_M;
    if (!stale) return;
    this.seaLevelM = sea;
    this.pending = true;
    const req = { seed: this.seed, seaLevelM: sea, centreX: camX, centreZ: camZ, extentM: t.extentM, n: t.texelN };
    bakeDepth(this.pool, req).then(
      (bake) => {
        this.pending = false;
        if (this.disposed) return;
        this.lastMs = bake.ms;
        this.upload(bake);
      },
      (err: unknown) => {
        this.pending = false;
        if (!isCancelled(err)) throw err;
      }
    );
  }

  info(): { bakes: number; lastMs: number; pending: boolean; centreX: number; centreZ: number } {
    return { bakes: this.bakes, lastMs: this.lastMs, pending: this.pending, centreX: this.centreX, centreZ: this.centreZ };
  }

  dispose(): void {
    this.disposed = true; // update() and the bake's resolve both check this
    this.pool.dispose();
    this.texture.dispose();
  }
}

export function createDepthMap(
  seed: number,
  dem: DemSource | null,
  tuning: () => DepthMapTuning
): DepthMap {
  return new DepthMapSystem(seed, dem, tuning);
}
