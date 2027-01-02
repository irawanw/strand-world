/* materialArrays.ts - turn the packed ground-material tiles into texture arrays.
 * Purpose: load public/materials/manifest.json plus one WebP tile per material per
 * array (written by tools/pack_materials.mjs) and hand the terrain shader three
 * `DataArrayTexture`s it can address by material layer index.
 * Inputs: those files, resolved against `base` (the app's BASE_URL, so the build
 * under /play/ finds them); the expected layer list from config/materials.
 * Outputs: `MaterialArrays` (three textures + the manifest's per-layer info + the
 * CPU byte count) or a MaterialPackError. `createFallbackArrays()` makes 1x1xN
 * stand-ins so the world still draws a plausible colour if the pack is absent (a
 * fresh clone that never ran `npm run assets`).
 * Layout (strand-mat-3): `albedo` = sRGB albedo, `detail` = tangent normal.xy
 * (0.5-biased) + the linear height ramp, `srao` = roughness + AO at half the
 * edge. Every tile's alpha is 255 ON PURPOSE: WebP and the 2D-canvas round trip
 * below treat alpha as compositing, so a data channel in alpha loses precision as
 * alpha approaches 0, and the height ramp reaches 0 in crevices.
 * Invariants: the decoded tile bytes are copied into the array buffer slice-major
 * (layer i occupies bytes [i*edge*edge*4, ...)), which is exactly three.js's
 * DataArrayTexture order; a manifest that does not match config/materials.ts
 * throws instead of silently re-skinning the world. Textures upload as plain
 * RGBA8 (`colorSpace = NoColorSpace`): the albedo is sRGB-encoded and the rest is
 * linear data, so the decode must happen in the shader. Never set an sRGB
 * internal format here.
 * Orientation: a data texture's row 0 is the bottom row; a ground material has no
 * preferred up direction, so we keep the file order and never flip.
 * How to change safely: any layout change bumps the pack `format` string in both
 * the packer and config MATERIAL_PACK_V1 - checkManifest() then throws instead of
 * silently mis-shading the world.
 * See also: docs/ARCHITECTURE.md "Ground material library". */
import * as THREE from 'three';
import { MATERIAL_COUNT, MATERIAL_PACK_V1, MATERIALS_V1 } from '../../config/materials';
import { MATERIAL_SLICE_IDS } from '../../config/materialVariants';
import { GROUND_TILE_IDS, groundTileUrl } from './groundTiles';
import { ColourStats } from '../../world/materials/colourStats';

export interface PackFile {
  bytes: number;
  sha256: string;
}

export interface PackLayer {
  id: string;
  asset: string;
  roughness: number;
  hasRoughness: boolean;
  hasAO: boolean;
  hasHeight: boolean;
  /** set only when the source maps were not square (aspect-stretched into the tile) */
  sourceSize?: string;
  files: { albedo: PackFile; detail: PackFile; srao: PackFile };
}

export interface PackManifest {
  format: string;
  /** albedo/detail tile edge in texels */
  size: number;
  /** the roughness/AO tile edge (half `size`: that data carries no visible grain) */
  srSize: number;
  layers: PackLayer[];
}

export interface MaterialArrays {
  /** albedo/detail layer edge length in texels */
  size: number;
  /** roughness/AO layer edge length in texels */
  srSize: number;
  layers: PackLayer[];
  /** RGB = sRGB albedo (alpha 255) */
  albedo: THREE.DataArrayTexture;
  /** RGB = tangent normal.xy*0.5+0.5 and the linear height ramp */
  detail: THREE.DataArrayTexture;
  /** RGB = roughness, AO, spare (half the edge) */
  srao: THREE.DataArrayTexture;
  /** CPU bytes held by the three arrays (mips not counted) */
  bytes: number;
  /** true when this is the tint-only stand-in rather than the real pack */
  fallback: boolean;
  /** why a stand-in replaced the pack (present only when fallback is true) */
  reason?: string;
  dispose(): void;
}

export class MaterialPackError extends Error {}

/** The CPU bytes behind an array texture. three types `image.data` as nullable;
 * every array here is built from a buffer we allocated, so a null is a bug. The
 * digest and the tests read the same bytes the GPU got, without a readback. */
export function arrayBytes(t: THREE.DataArrayTexture): Uint8Array {
  const d = t.image.data;
  if (!(d instanceof Uint8Array)) {
    throw new MaterialPackError(`${t.name || 'material array'}: no Uint8Array bytes`);
  }
  return d;
}

/** Throw unless a manifest describes exactly the pack this build expects.
 * Pure, so a Node test can run it against the file the packer wrote. */
export function checkManifest(m: PackManifest): void {
  if (m.format !== MATERIAL_PACK_V1.format) {
    throw new MaterialPackError(
      `material pack format ${m.format} != ${MATERIAL_PACK_V1.format}: re-run tools/pack_materials.mjs`
    );
  }
  if (!Number.isInteger(m.size) || m.size < 4 || !Number.isInteger(m.srSize) || m.srSize < 4) {
    throw new MaterialPackError(`material pack size ${m.size}/${m.srSize} is not usable`);
  }
  // Rule layers first, then the variant scans (config/materialVariants.ts).
  const want = MATERIAL_SLICE_IDS.join(',');
  const got = m.layers.map((l) => l.id).join(',');
  if (want !== got) {
    throw new MaterialPackError(
      `material pack layers [${got}] != config order [${want}]: re-pack, do not reorder casually`
    );
  }
}

/** RGBA8 array texture: mipmapped, clamped, and anisotropic. The anisotropy is
 * the point of close-up pass - at 1 the 2K grain turns to mush on the
 * grazing planes that fill most of a walking camera's frame. three.js clamps the
 * value to the device maximum at upload, so asking for 16 is safe everywhere.
 * No `wrapR` here: three's DataArrayTexture already defaults the layer axis to
 * ClampToEdge (and @types/three 0.180 mistypes that field as boolean). */
function makeArray(data: Uint8Array, edge: number, aniso: number): THREE.DataArrayTexture {
  // Depth from the bytes: the pack holds the rule layers AND the variant slices
  // (config/materialVariants.ts), the 1x1 fallback only the rule layers.
  const depth = data.length / (edge * edge * 4);
  const t = new THREE.DataArrayTexture(data, edge, edge, depth);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Decode a WebP tile into raw RGBA bytes with NO colour conversion and NO
 * premultiplication (we need the stored bytes, not the browser's linearised or
 * composited ones). Safe here only because the packer pins alpha to 255. */
async function decodeRgba(url: URL, expectW: number, expectH: number): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new MaterialPackError(`${url.pathname}: ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none'
  });
  if (bmp.width !== expectW || bmp.height !== expectH) {
    bmp.close();
    throw new MaterialPackError(
      `${url.pathname} is ${bmp.width}x${bmp.height}, expected ${expectW}x${expectH}`
    );
  }
  const { width, height } = bmp; // close() zeroes the bitmap's dimensions
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new MaterialPackError('2D canvas unavailable for the material pack');
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer);
}

/** Resolve a pack path against the app root. `import.meta.env.BASE_URL` is a
 * PATH (`/` or `/play/`), and `new URL(path, '/')` throws "Invalid base URL" in
 * a browser - a bare path is not an absolute base - so resolve it against the
 * document first. A missing trailing slash would drop the last path segment. */
function packRoot(base: string | URL): URL {
  if (typeof base !== 'string') return base;
  const withSlash = base.endsWith('/') ? base : `${base}/`;
  return new URL(withSlash, document.baseURI);
}

/** Load the packed arrays. Rejects with MaterialPackError on any mismatch.
 * `anisotropy` defaults to 16; pass 1 from a test that wants the plain upload. */
export async function loadMaterialArrays(
  base: string | URL = import.meta.env.BASE_URL,
  anisotropy = 16
): Promise<MaterialArrays> {
  const root = packRoot(base);
  const manRes = await fetch(new URL(MATERIAL_PACK_V1.manifest, root));
  if (!manRes.ok) {
    throw new MaterialPackError(`${MATERIAL_PACK_V1.manifest}: ${manRes.status}`);
  }
  const manifest = (await manRes.json()) as PackManifest;
  checkManifest(manifest);
  const { size, srSize } = manifest;
  const n = manifest.layers.length;
  const big = size * size * 4;
  const small = srSize * srSize * 4;
  // the baked ground tiles follow the pack's layers (their roughness layer stays unused)
  const all = n + GROUND_TILE_IDS.length;
  const albedoBuf = new Uint8Array(big * all);
  const detailBuf = new Uint8Array(big * all);
  const sraoBuf = new Uint8Array(small * all);
  // All layers in flight: the network is the slow part (24 tiles), and decoding
  // per tile keeps the peak at one tile per array instead of the whole pack.
  const tiles = GROUND_TILE_IDS.map(async (id, j) => {
    const at = (map: 'albedo' | 'detail') => decodeRgba(new URL(groundTileUrl(id, map), document.baseURI), size, size);
    const [a, d] = await Promise.all([at('albedo'), at('detail')]);
    albedoBuf.set(a, (n + j) * big);
    detailBuf.set(d, (n + j) * big);
  });
  await Promise.all([
    ...tiles,
    ...manifest.layers.map(async (layer, i) => {
      const at = (dir: string, edge: number) =>
        decodeRgba(new URL(`${dir}/${layer.id}.webp`, root), edge, edge);
      const [a, d, s] = await Promise.all([
        at(MATERIAL_PACK_V1.albedo, size),
        at(MATERIAL_PACK_V1.detail, size),
        at(MATERIAL_PACK_V1.srao, srSize)
      ]);
      albedoBuf.set(a, i * big);
      detailBuf.set(d, i * big);
      sraoBuf.set(s, i * small);
    })
  ]);
  const albedo = makeArray(albedoBuf, size, anisotropy);
  const detail = makeArray(detailBuf, size, anisotropy);
  const srao = makeArray(sraoBuf, srSize, anisotropy);
  albedo.name = 'matAlbedo';
  detail.name = 'matDetail';
  srao.name = 'matSRAO';
  return {
    size,
    srSize,
    layers: manifest.layers,
    albedo,
    detail,
    srao,
    bytes: albedoBuf.length + detailBuf.length + sraoBuf.length,
    fallback: false,
    dispose() {
      albedo.dispose();
      detail.dispose();
      srao.dispose();
    }
  };
}

/** One texel per layer, tint-coloured: the world keeps its current look if the
 * pack was never generated, and the shader needs no null branch. */
export function createFallbackArrays(reason = 'pack not loaded'): MaterialArrays {
  const albedo = new Uint8Array(MATERIAL_COUNT * 4);
  const nrm = new Uint8Array(MATERIAL_COUNT * 4);
  const sr = new Uint8Array(MATERIAL_COUNT * 4);
  for (let i = 0; i < MATERIAL_COUNT; i++) {
    const def = MATERIALS_V1[i]!;
    const o = i * 4;
    // The stand-in is the scan's measured mean times the tint, sRGB-encoded (the
    // shader decodes the bytes, so this shades within a hair of the real pack).
    // The tint ALONE would be a flat white for any row that lifts a dark scan.
    for (let c = 0; c < 3; c++) {
      const lin = def.tint[c]! * def.scanAlbedo[c]!;
      albedo[o + c] = Math.round(255 * Math.min(1, Math.max(0, encodeSrgb(lin))));
    }
    albedo[o + 3] = 255;
    nrm[o] = 128; // flat tangent normal
    nrm[o + 1] = 128;
    nrm[o + 2] = 128; // mid height
    nrm[o + 3] = 255;
    sr[o] = Math.round(255 * def.roughness);
    sr[o + 1] = 255; // no occlusion
    sr[o + 2] = 0;
    sr[o + 3] = 255;
  }
  const a = makeArray(albedo, 1, 1);
  const d = makeArray(nrm, 1, 1);
  const s = makeArray(sr, 1, 1);
  return {
    size: 1,
    srSize: 1,
    layers: MATERIALS_V1.map((d2) => ({
      id: d2.id,
      asset: d2.asset,
      roughness: d2.roughness,
      hasRoughness: false,
      hasAO: false,
      hasHeight: false,
      files: { albedo: { bytes: 4, sha256: '' }, detail: { bytes: 4, sha256: '' }, srao: { bytes: 4, sha256: '' } }
    })),
    albedo: a,
    detail: d,
    srao: s,
    bytes: albedo.length + nrm.length + sr.length,
    fallback: true,
    reason,
    dispose() {
      a.dispose();
      d.dispose();
      s.dispose();
    }
  };
}

/** linear -> sRGB byte space, the inverse of the shader's `pow(c, 2.2)`. */
function encodeSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** sRGB byte -> linear light: the inverse of `encodeSrgb`, and of the shader's own
 * decode. A mean has to be taken in the space the light is computed in, so the far
 * average colour matches what the sampled texels would have given. */
const LINEAR = Float64Array.from({ length: 256 }, (_, byte) => {
  const v = byte / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
});
const decodeSrgb = (byte: number): number => LINEAR[byte]!;

/** The per-layer MEAN surface, measured off the bytes the GPU was given: linear
 * albedo in rgb and ambient occlusion in `a`, roughness in the parallel array.
 * shaders/lib/ground.glsl draws this past `avgToM` INSTEAD of sampling the arrays
 * so the far ground costs zero texture fetches and
 * still keeps its own colour. The fallback arrays carry the scan's measured mean, so
 * the number is honest whether or not the pack loaded.
 * `dev` is the per-channel standard deviation of the same samples: a variant scan has
 * to be pulled onto its base layer's SPREAD as well as its mean, or the swap changes the
 * colour as well as the grain (config/materialVariants.ts `variantColour`).
 * Every 8th texel on both axes is far past enough for a mean, a spread and keeps a 2K
 * pack to a few milliseconds; the stride is fixed, so the result is deterministic. */
export function layerMeans(a: MaterialArrays): {
  col: THREE.Vector4[];
  dev: THREE.Vector3[];
  rough: number[];
} {
  const alb = arrayBytes(a.albedo);
  const sra = arrayBytes(a.srao);
  const stride = 8;
  const col: THREE.Vector4[] = [];
  const dev: THREE.Vector3[] = [];
  const rough: number[] = [];
  for (let i = 0; i < a.layers.length; i++) {
    const stats = new ColourStats();
    for (let y = 0; y < a.size; y += stride) {
      for (let x = 0; x < a.size; x += stride) {
        const o = (i * a.size * a.size + y * a.size + x) * 4;
        stats.add(
          decodeSrgb(alb[o] ?? 0),
          decodeSrgb(alb[o + 1] ?? 0),
          decodeSrgb(alb[o + 2] ?? 0)
        );
      }
    }
    const { r: mr, g: mg, b: mb } = stats.mean();
    const spread = stats.sd();
    let rg = 0;
    let ao = 0;
    let m = 0;
    for (let y = 0; y < a.srSize; y += stride) {
      for (let x = 0; x < a.srSize; x += stride) {
        const o = (i * a.srSize * a.srSize + y * a.srSize + x) * 4;
        rg += (sra[o] ?? 0) / 255;
        ao += (sra[o + 1] ?? 0) / 255;
        m++;
      }
    }
    const aoMean = ao / Math.max(m, 1);
    col.push(new THREE.Vector4(mr, mg, mb, aoMean));
    dev.push(new THREE.Vector3(spread.r, spread.g, spread.b));
    rough.push(rg / Math.max(m, 1));
  }
  return { col, dev, rough };
}
