/* rockAssets.ts (PV-a) - the scanned rocks the scatter draws: two GLBs (one per
 * LOD, every rock as its own named node) plus one 1K map triple per rock set.
 *
 * Purpose: turn `public/models/rocks/manifest.json` (the contract written by
 * tools/fetch_models.mjs) into render-ready geometry and textures, so the
 * scatter system never touches a loader and never guesses a file name.
 *
 * Inputs: the app root (BASE_URL, so /play/ and /preview/ work), the max
 * anisotropy from the renderer.
 * Outputs: `RockAssets` - `models[i]` in manifest order (that index is the
 * `I_MODEL` slot of a scatter record), each with its LOD0/LOD1 geometry and a
 * shared `RockTextureSet` per rock SET (six sets, so 18 maps for 32 rocks), plus
 * `dispose()` for the hot-reload path.
 *
 * Layout invariants that come from the bake tool, not from three.js:
 * - geometry is POSITION/NORMAL/TEXCOORD_0 + indices, re-centred on its XZ bbox
 *   centre with the LOWEST vertex at y = 0 - which is why the instance transform
 *   only has to translate by (x, base, z) and why the sink works in metres;
 * - UVs are the glTF ones (origin top-left) and the maps are uploaded from an
 *   ImageBitmap with `flipY = false`, the orientation WebGL always used (WebGLTextures
 *   skips UNPACK_FLIP_Y_WEBGL for ImageBitmap sources) and the one WebGPU only gets
 *   when it is set (its backend honours flipY). Flipping either side would hang the
 *   moss under the rock.
 * - `_arm` is glTF ORM-ish: R = ambient occlusion, G = roughness, B = metallic
 *   (Poly Haven's channel order), so the shader reads .g for roughness and .r
 *   for AO - NOT the usual rRAO.
 *
 * How to change safely: add a rock in tools/fetch_models.mjs, re-run it, and
 * this file follows the manifest; nothing here is per-rock. Maps are 1K-2K by
 * design (~20 MB of VRAM a 2K map with mipmaps): raising the
 * resolution is a manifest field, not a code change. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const ROCK_DIR = 'models/rocks';

/** One row of the bake manifest: one physical rock out of a Poly Haven set. */
export interface RockModelDef {
  readonly name: string;
  readonly asset: string;
  readonly tris0: number;
  readonly tris1: number;
  readonly heightM: number;
  readonly radiusM: number;
  readonly albedo: string;
  readonly normal: string;
  readonly arm: string;
}

export interface RockManifest {
  readonly resolution: string;
  readonly lod0: string;
  readonly lod1: string;
  readonly source: string;
  readonly models: readonly RockModelDef[];
}

/** The three maps of one rock SET, shared by every rock that came out of it. */
export interface RockTextureSet {
  readonly asset: string;
  readonly albedo: THREE.Texture;
  readonly normal: THREE.Texture;
  readonly arm: THREE.Texture;
}

export interface RockModel {
  readonly def: RockModelDef;
  /** [LOD0, LOD1] - the LOD1 mesh is the 400-triangle decimation. */
  readonly lod: readonly [THREE.BufferGeometry, THREE.BufferGeometry];
  readonly set: RockTextureSet;
}

export interface RockAssets {
  readonly manifest: RockManifest;
  /** Manifest order: the array index IS the model index in a scatter record. */
  readonly models: readonly RockModel[];
  readonly tris: { readonly lod0: number; readonly lod1: number };
  dispose(): void;
}

export class RockAssetError extends Error {}

function isRockManifest(v: unknown): v is RockManifest {
  const m = v as RockManifest;
  return !!m && Array.isArray(m.models) && m.models.length > 0 && typeof m.lod0 === 'string';
}

/** One map, uploaded from an ImageBitmap so the stored bytes are the bytes the
 * shader sees (no browser colour conversion - three.js decodes sRGB itself via
 * `colorSpace`) and no vertical flip. */
async function loadMap(url: URL, srgb: boolean, anisotropy: number): Promise<THREE.Texture> {
  const res = await fetch(url);
  if (!res.ok) throw new RockAssetError(`${url.pathname}: ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none'
  });
  const tex = new THREE.Texture(bmp);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  // Stated, not defaulted: WebGL ignores flipY for an ImageBitmap, but three's WebGPU
  // backend applies it (copyExternalImageToTexture), so the default `true` turned every
  // rock map upside down there - wrong albedo, empty-atlas ARM, black far stones.
  tex.flipY = false;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Every mesh in a parsed GLB, by node name (the bake names one node per rock). */
function geometriesByName(scene: THREE.Object3D): Map<string, THREE.BufferGeometry> {
  const out = new Map<string, THREE.BufferGeometry>();
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const geo = o.geometry as THREE.BufferGeometry;
    if (!geo.getAttribute('position') || !geo.getAttribute('uv')) {
      throw new RockAssetError(`${o.name}: rock geometry needs NORMAL and TEXCOORD_0`);
    }
    out.set(o.name, geo);
  });
  return out;
}

async function parseGlb(root: URL, file: string): Promise<Map<string, THREE.BufferGeometry>> {
  const url = new URL(`${ROCK_DIR}/${file}`, root);
  const res = await fetch(url);
  if (!res.ok) throw new RockAssetError(`${url.pathname}: ${res.status}`);
  const buf = await res.arrayBuffer();
  // `parse` on an ArrayBuffer needs no path: the bake strips materials and
  // textures, so there is nothing external for the loader to resolve.
  const gltf = await new GLTFLoader().parseAsync(buf, '');
  return geometriesByName(gltf.scene);
}

/** Load the manifest, both LOD files and the map triples. Rejects with
 * RockAssetError if the manifest and the GLBs disagree - that is a stale bake,
 * and drawing half a rock is worse than not drawing the scatter at all. */
export async function loadRockAssets(
  base: string | URL = import.meta.env.BASE_URL,
  anisotropy = 16
): Promise<RockAssets> {
  const root = typeof base === 'string' ? new URL(`${base.replace(/\/?$/, '/')}`, document.baseURI) : base;
  const manRes = await fetch(new URL(`${ROCK_DIR}/manifest.json`, root));
  if (!manRes.ok) throw new RockAssetError(`${ROCK_DIR}/manifest.json: ${manRes.status}`);
  const manifest: unknown = await manRes.json();
  if (!isRockManifest(manifest)) throw new RockAssetError('rock manifest is not a v1 manifest');

  const sets = new Map<string, Promise<RockTextureSet>>();
  const loadSet = async (def: RockModelDef): Promise<RockTextureSet> => {
    const [albedo, normal, arm] = await Promise.all([
      loadMap(new URL(`${ROCK_DIR}/${def.albedo}`, root), true, anisotropy),
      loadMap(new URL(`${ROCK_DIR}/${def.normal}`, root), false, anisotropy),
      loadMap(new URL(`${ROCK_DIR}/${def.arm}`, root), false, anisotropy)
    ]);
    return { asset: def.asset, albedo, normal, arm };
  };
  // every picture on its way at once: one set after the other was 2 s of the loading screen
  for (const def of manifest.models) if (!sets.has(def.asset)) sets.set(def.asset, loadSet(def));
  const [byName0, byName1, pictures] = await Promise.all([
    parseGlb(root, manifest.lod0),
    parseGlb(root, manifest.lod1),
    Promise.all(sets.values())
  ]);
  const setOf = new Map(pictures.map((s) => [s.asset, s]));

  const models: RockModel[] = [];
  let tris0 = 0;
  let tris1 = 0;
  for (const def of manifest.models) {
    const geo0 = byName0.get(def.name);
    const geo1 = byName1.get(def.name);
    if (!geo0 || !geo1) {
      throw new RockAssetError(
        `${def.name} is in the manifest but not in ${manifest.lod0}/${manifest.lod1} ` +
          `- re-run tools/fetch_models.mjs`
      );
    }
    models.push({ def, lod: [geo0, geo1], set: setOf.get(def.asset)! });
    tris0 += def.tris0;
    tris1 += def.tris1;
  }

  const textures = pictures.flatMap((s) => [s.albedo, s.normal, s.arm]);
  const geometries = [...byName0.values(), ...byName1.values()];
  return {
    manifest,
    models,
    tris: { lod0: tris0, lod1: tris1 },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const t of textures) t.dispose();
    }
  };
}
