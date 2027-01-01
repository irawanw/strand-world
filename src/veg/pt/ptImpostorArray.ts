/* ptImpostorArray.ts - the PT oak variants' impostor atlases as ONE texture array per channel
 * (user 12-29: 6-10 oak variants, "slight loading time and slight vram increase").
 * Purpose: bake each variant with bakePtImpostor (the exact single-oak bake), then GPU-copy its
 *   three render targets (albedo, normal, aux) into layer v of three DataArrayTextures, so the
 *   field draws every variant in its one K2 draw (iLayer = variant) and the per-variant render
 *   targets are freed (one copy in VRAM, ~67 MB a layer at 2048^2 x 3 channels).
 * Inputs: the WebGPU renderer, per-variant L2-first lods (+ the shared maps), the build height.
 * Outputs: { packs (layer v's LoadedPack, its textures now the arrays), arrays, dispose } or null.
 * Invariants: texel-exact GPU copies of level 0 (no readback, no re-encode); the array owns a
 *   FULL mip chain minted once after the last copy (three's per-layer mip pass, as buildMipsOnce
 *   does for the single-oak targets); layer v = variant v = ptOakVariantAt's index.
 * How to change safely: the bake layout lives in ptImpostorBake.ts (change both or neither);
 *   a variant with another grid/cell size cannot share the array (bakePtImpostor fixes it). */
import * as THREE from 'three';
import type { LoadedPack } from '../../render/veg/pack/packLoader';
import type { AtlasArrays } from '../../render/veg/pack/atlasArray';
import type { PtLod, PtWireMaps } from './ptBuild';
import { bakePtImpostor } from './ptImpostorBake';

interface GpuTexBackend { get(t: THREE.Texture): { texture?: { mipLevelCount?: number } } }
interface CopyRenderer {
  backend: GpuTexBackend & { textureUtils: { generateMipmaps(t: THREE.Texture): void } };
  initTexture(t: THREE.Texture): void;
  copyTextureToTexture(src: THREE.Texture, dst: THREE.Texture, region: THREE.Box2 | null,
    pos: THREE.Vector3 | null, srcLevel?: number, dstLevel?: number): void;
}

function makeArray(w: number, h: number, n: number, zero: Uint8Array): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(zero, w, h, n);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; // allocates the full chain (log2(max(w, h)) + 1 levels)
  t.needsUpdate = true;
  return t;
}

export interface PtImpostorArrayResult { packs: LoadedPack[]; arrays: AtlasArrays; dispose(): void }

/** One layer: its L2-first lods, its species' maps and its picture's leaf brightness. */
export interface ArrayVariant { lods: readonly PtLod[]; maps: PtWireMaps; leafGain?: number | undefined }

/** Bakes under way at the same time; each holds three 2048^2 targets (~67 MB) until it is copied. */
const AT_ONCE = 4;

export async function bakePtImpostorArray(renderer: THREE.WebGLRenderer,
  variants: readonly ArrayVariant[], heightM: number): Promise<PtImpostorArrayResult | null> {
  const t0 = performance.now();
  const r = renderer as unknown as CopyRenderer;
  const packs: LoadedPack[] = [];
  let arrays: AtlasArrays | null = null;
  let srcMips = 0;
  try {
    // a bake is a short burst of draws, then a long wait for its read-back behind the game's own frames: waits overlap
    const waiting: ReturnType<typeof bakePtImpostor>[] = [];
    for (let v = 0; v < variants.length; v++) {
      for (let a = v + waiting.length; a < Math.min(variants.length, v + AT_ONCE); a++) {
        waiting.push(bakePtImpostor(renderer, variants[a]!.lods, variants[a]!.maps, heightM, { leafGain: variants[a]!.leafGain }));
        await new Promise((ok) => requestAnimationFrame(ok)); // one burst a frame
      }
      const baked = await waiting.shift()!;
      if (!baked) throw new Error(`variant ${v} bake failed`);
      const src = [baked.pack.albedo, baked.pack.normal, baked.pack.aux] as THREE.Texture[];
      const img = src[0]!.image as { width: number; height: number };
      const w = img.width, h = img.height;
      if (v === 0) srcMips = r.backend.get(src[0]!).texture?.mipLevelCount ?? 0;
      if (!arrays) {
        const zero = new Uint8Array(w * h * 4 * variants.length);
        arrays = { albedo: makeArray(w, h, variants.length, zero),
          normal: makeArray(w, h, variants.length, zero), aux: makeArray(w, h, variants.length, zero) };
        for (const t of Object.values(arrays)) { r.initTexture(t); t.generateMipmaps = false; }
      }
      const dst = [arrays.albedo, arrays.normal, arrays.aux] as const;
      const box = new THREE.Box2(new THREE.Vector2(0, 0), new THREE.Vector2(w, h));
      for (let c = 0; c < 3; c++) r.copyTextureToTexture(src[c]!, dst[c]!, box, new THREE.Vector3(0, 0, v), 0, 0);
      packs.push({ ...baked.pack, albedo: dst[0], normal: dst[1], aux: dst[2] });
      baked.dispose(); // the per-variant targets: the array holds the only copy now
    }
    const a = arrays!;
    // the mips from the copied level 0, every layer, once (the source targets' own chain was
    // never copyable: they are created with ONE level, measured 12-29 '1 mips', and a 1-level
    // array made every far impostor sample the 2048^2 base: spawn 22.1 -> 17.5 fps, impostor only)
    for (const t of Object.values(a)) r.backend.textureUtils.generateMipmaps(t);
    for (const t of Object.values(a)) (t.image as { data: Uint8Array | null }).data = null; // CPU zeros
    const mips = r.backend.get(a.albedo).texture?.mipLevelCount ?? 0;
    console.info(`[pt] tree variants: ${variants.length} impostor layers (${mips} mips, source ${srcMips}) in ${(performance.now() - t0).toFixed(0)} ms`);
    return { packs, arrays: a, dispose: () => { for (const t of Object.values(a)) t.dispose(); } };
  } catch (e) {
    console.error('[pt] tree variant impostor array FAILED', String((e as Error)?.stack ?? e).slice(0, 600));
    if (arrays) for (const t of Object.values(arrays)) t.dispose();
    return null;
  }
}
