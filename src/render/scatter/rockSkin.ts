/* rockSkin.ts - textures and the tree-cover map behind shaders/lib/rockSkin.glsl.
 * Purpose: one stone scan, one moss scan and one "how much tree is above this spot" map for all rocks.
 * Inputs: assets/rocks/*.webp (tools/bake_rock_skin.py); the planted tree records (fillCanopy).
 * Outputs: rockSkinUniforms() shared by reference; fillCanopy(), called once when the forest is planted.
 * Invariants: neutral 1x1 pixels until the scans arrive (factor 1, flat, no moss), so nothing waits on them;
 *   the canopy texture object never changes, only its bytes.
 * How to change safely: numbers in config/rockSkin.ts. */
import * as THREE from 'three';
import { ROCK_SKIN_V1 as K } from '../../config/rockSkin';
import stoneUrl from '../../../assets/rocks/stone.webp?url';
import mossUrl from '../../../assets/rocks/moss.webp?url';

export interface RockSkinUniforms {
  uStoneTex: { value: THREE.Texture };
  uMossTex: { value: THREE.Texture };
  uCanopy: { value: THREE.Texture };
  uCanopyWin: { value: THREE.Vector4 };
  uStoneK: { value: THREE.Vector4 };
  uMossK: { value: THREE.Vector4 };
  uMossLo: { value: THREE.Vector3 };
  uMossHi: { value: THREE.Vector3 };
}

function scan(url: string): THREE.Texture {
  const c = new OffscreenCanvas(1, 1), g = c.getContext('2d')!;
  g.fillStyle = 'rgb(128,128,128)'; g.fillRect(0, 0, 1, 1);
  const t = new THREE.Texture(c.transferToImageBitmap());
  t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4;
  t.needsUpdate = true;
  fetch(url).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.blob(); })
    .then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }))
    .then((bmp) => { t.dispose(); t.image = bmp; t.needsUpdate = true; })
    .catch((e: unknown) => console.warn(`[rock] scan failed: ${String(e)}`));
  return t;
}

const n = K.canopyTexels;
const canopy = new THREE.DataTexture(new Uint8Array(n * n), n, n, THREE.RedFormat, THREE.UnsignedByteType);
canopy.minFilter = canopy.magFilter = THREE.LinearFilter;
const win = new THREE.Vector4(0, 0, 0, 0);
let shared: RockSkinUniforms | null = null;

export function rockSkinUniforms(): RockSkinUniforms {
  return shared ??= {
    uStoneTex: { value: scan(stoneUrl) }, uMossTex: { value: scan(mossUrl) },
    uCanopy: { value: canopy }, uCanopyWin: { value: win },
    uStoneK: { value: new THREE.Vector4(1 / K.stoneM[0], 1 / K.stoneM[1], K.grain, K.relief) },
    uMossK: { value: new THREE.Vector4(1 / K.mossM, K.mossRelief, K.mossAmount, K.mossShade) },
    uMossLo: { value: new THREE.Vector3(...K.mossLo) }, uMossHi: { value: new THREE.Vector3(...K.mossHi) }
  };
}

/** Crown area of every tree, shared over the four nearest texels, then spread one texel round:
 * a wood shades the ground between its trees too (records: x, y, z, yaw, size, kind). */
export function splatCanopy(out: Uint8Array, side: number, records: Float32Array, x0: number, z0: number, sizeM: number, crownM: number): void {
  const cell = sizeM / side, sum = new Float32Array(side * side);
  for (let o = 0; o < records.length; o += 6) {
    const u = (records[o]! - x0) / cell - 0.5, v = (records[o + 2]! - z0) / cell - 0.5;
    const i = Math.floor(u), j = Math.floor(v);
    if (i < 0 || j < 0 || i >= side - 1 || j >= side - 1) continue;
    const r = crownM * records[o + 4]!, a = (Math.PI * r * r) / (cell * cell), fu = u - i, fv = v - j, k = j * side + i;
    sum[k]! += a * (1 - fu) * (1 - fv); sum[k + 1]! += a * fu * (1 - fv);
    sum[k + side]! += a * (1 - fu) * fv; sum[k + side + 1]! += a * fu * fv;
  }
  for (let j = 1; j < side - 1; j++) for (let i = 1; i < side - 1; i++) {
    const k = j * side + i, row = (r: number): number => sum[r - 1]! + 2 * sum[r]! + sum[r + 1]!;
    out[k] = Math.round(255 * Math.min(1, (row(k - side) + 2 * row(k) + row(k + side)) / 16 * K.canopyGain));
  }
}

export function fillCanopy(records: Float32Array, x0: number, z0: number, sizeM: number): void {
  splatCanopy(canopy.image.data as unknown as Uint8Array, n, records, x0, z0, sizeM, K.crownM);
  canopy.needsUpdate = true;
  win.set(x0, z0, 1 / sizeM, 1);
}
