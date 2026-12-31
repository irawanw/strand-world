/* tileTexturePool.ts - recycle terrain tile textures instead of allocating.
 *
 * A tile used to `new DataTexture` + `initTexture` and dispose() on eviction,
 * so every camera move cost ANGLE a fresh Vulkan image and a destroy (5 per
 * tile); a 4-tile burst measured 101-135 ms frames. A pooled texture keeps its
 * `Source`, so three's source cache key is unchanged and the re-pointed upload
 * goes into the SAME GL texture (initTexture then only re-uploads the bytes).
 * Invariant: a texture is in a free list XOR referenced by exactly one live
 *   node's uniform slot, never both. Past `cap` per kind, a released texture is
 *   disposed for real (24 x (27.1 + 13.5) KB = ~1 MB held at most). */
import * as THREE from 'three';

/** RGBA32F heights or RGBA16F normals. */
export type TileKind = 'f32' | 'f16';

export class TileTexturePool {
  private readonly free: Record<TileKind, THREE.DataTexture[]> = { f32: [], f16: [] };

  constructor(
    private readonly gridN: number,
    /** filter for the f32 height tiles (LINEAR needs OES_texture_float_linear) */
    private readonly f32Filter: THREE.MagnificationTextureFilter,
    private readonly upload: ((t: THREE.Texture) => void) | undefined,
    private readonly cap = 24
  ) {}

  /** A texture holding `data`, uploaded now (not at its first draw). The f16
   * normal tiles are always LINEAR (core in WebGL2): nearest on a normal map is
   * one flat facet per texel, tens of metres on a far node. */
  take(kind: TileKind, data: Float32Array | Uint16Array): THREE.DataTexture {
    const t = this.free[kind].pop();
    if (t === undefined) {
      const type = kind === 'f32' ? THREE.FloatType : THREE.HalfFloatType;
      const fresh = new THREE.DataTexture(data, this.gridN, this.gridN, THREE.RGBAFormat, type);
      fresh.minFilter = fresh.magFilter = kind === 'f32' ? this.f32Filter : THREE.LinearFilter;
      fresh.needsUpdate = true;
      this.upload?.(fresh);
      return fresh;
    }
    t.image.data = data;
    t.needsUpdate = true;
    this.upload?.(t); // re-upload into the texture's existing GL object
    return t;
  }

  /** Return a texture to its free list (or dispose it past the cap). */
  release(kind: TileKind, t: THREE.DataTexture): void {
    if (this.free[kind].length < this.cap) this.free[kind].push(t);
    else t.dispose();
  }

  dispose(): void {
    for (const t of this.free.f32.splice(0)) t.dispose();
    for (const t of this.free.f16.splice(0)) t.dispose();
  }
}
