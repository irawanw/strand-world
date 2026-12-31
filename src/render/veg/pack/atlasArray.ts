/* atlasArray.ts (KINDS_AT_SCALE K2) - every planted variant's impostor atlases as ONE texture
 * array per channel (albedo, normal, aux), so one draw and one sun caster serve all variants.
 * Inputs: the packs (same grid and cell size - checked) and their root URL.
 * Outputs: { albedo, normal, aux } DataArrayTextures, layer i = packs[i].
 * Invariants: texel-exact copies of the baked PNGs (pngRgba, no canvas premultiply); rows are
 *   flipped so layer i samples exactly like the single-pack TextureLoader texture (flipY on);
 *   raw colour space and trilinear mips, as the single-pack textures had; every layer has the
 *   SAME normalEnc (vec3 read as oct is garbage - fail loud, E1).
 * How to change safely: a pack with another grid/cell size cannot share the array - give it
 *   its own row group (fail loud here rather than sample the wrong frame). */
import * as THREE from 'three';
import type { LoadedPack } from './packLoader';
import { fetchPngRgba } from './pngRgba';

export interface AtlasArrays { albedo: THREE.DataArrayTexture; normal: THREE.DataArrayTexture; aux: THREE.DataArrayTexture }

async function layerStack(urls: readonly string[]): Promise<THREE.DataArrayTexture> {
  const imgs = await Promise.all(urls.map(fetchPngRgba));
  const { width: w, height: h } = imgs[0]!, row = w * 4, layer = row * h;
  const data = new Uint8Array(layer * imgs.length);
  imgs.forEach((im, i) => {
    if (im.width !== w || im.height !== h) throw new Error(`atlasArray: ${urls[i]} is ${im.width}x${im.height}, layer 0 ${w}x${h}`);
    for (let y = 0; y < h; y++) data.set(im.data.subarray(y * row, (y + 1) * row), i * layer + (h - 1 - y) * row);
  });
  const t = new THREE.DataArrayTexture(data, w, h, imgs.length);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

export async function loadAtlasArrays(root: string, packs: readonly LoadedPack[]): Promise<AtlasArrays> {
  const a0 = packs[0]!.meta.atlas;
  const enc0 = (a0 as { normalEnc?: string }).normalEnc;
  for (const p of packs) {
    if (p.meta.atlas.grid !== a0.grid || p.meta.atlas.px !== a0.px || !p.meta.atlas.auxUrl)
      throw new Error(`atlasArray: pack ${p.meta.variant} grid/px/aux differ from pack ${packs[0]!.meta.variant}`);
    // E1: a vec3 (plain averaged normal) layer sampled as oct - or the reverse - is garbage,
    // so fail before any draw rather than silently showing the wrong crown shading.
    const enc = (p.meta.atlas as { normalEnc?: string }).normalEnc;
    if (enc !== enc0)
      throw new Error(`atlasArray: pack ${p.meta.variant} normalEnc ${enc} differs from pack ${packs[0]!.meta.variant} ${enc0}`);
  }
  const url = (u: string): string => `${root.replace(/\/$/, '')}/${u}`;
  const [albedo, normal, aux] = await Promise.all([
    layerStack(packs.map((p) => url(p.meta.atlas.url))),
    layerStack(packs.map((p) => url(p.meta.atlas.normalUrl))),
    layerStack(packs.map((p) => url(p.meta.atlas.auxUrl!)))
  ]);
  return { albedo, normal, aux };
}
