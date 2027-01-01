/* rockSkin.ts - textures and the tree-cover map behind shaders/lib/rockSkin.glsl.
 * Purpose: one stone scan, one moss scan and one "how much tree is above this spot" map for all rocks.
 * Inputs: assets/rocks/*.webp (tools/bake_rock_skin.py); tree records as they come and go (changeCanopy).
 * Outputs: rockSkinUniforms() shared by reference; changeCanopy().
 * Invariants: neutral 1x1 pixels until the scans arrive (factor 1, flat, no moss), so nothing waits on them;
 *   the canopy texture object never changes, only its bytes; it repeats every canopyM metres, so the
 *   ground around the player is always on it.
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
canopy.wrapS = canopy.wrapT = THREE.RepeatWrapping;
const win = new THREE.Vector4(-K.canopyM / 2, -K.canopyM / 2, 1 / K.canopyM, 1);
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

/** Add (sign 1) or take away (-1) the crown area of trees in a repeating map of `sizeM` metres, shared over
 * the four nearest texels, then spread one texel round: a wood shades the ground between its trees too
 * (records: x, y, z, yaw, size, kind). Only the touched part of `out` is written. */
export function splatCanopy(sum: Float32Array, out: Uint8Array, side: number, sizeM: number, records: Float32Array, sign: number, crownM: number): void {
  const cell = sizeM / side, wrap = (i: number): number => ((i % side) + side) % side;
  let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
  for (let o = 0; o < records.length; o += 6) {
    const u = records[o]! / cell + side / 2 - 0.5, v = records[o + 2]! / cell + side / 2 - 0.5;
    const i = Math.floor(u), j = Math.floor(v), r = crownM * records[o + 4]!, a = (sign * Math.PI * r * r) / (cell * cell);
    const fu = u - i, fv = v - j, x0 = wrap(i), x1 = wrap(i + 1), z0 = wrap(j) * side, z1 = wrap(j + 1) * side;
    sum[z0 + x0]! += a * (1 - fu) * (1 - fv); sum[z0 + x1]! += a * fu * (1 - fv);
    sum[z1 + x0]! += a * (1 - fu) * fv; sum[z1 + x1]! += a * fu * fv;
    i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
  }
  for (let j = j0 - 1; j <= Math.min(j1 + 2, j0 + side); j++) {
    const up = wrap(j - 1) * side, at = wrap(j) * side, down = wrap(j + 1) * side;
    for (let i = i0 - 1; i <= Math.min(i1 + 2, i0 + side); i++) {
      const l = wrap(i - 1), k = wrap(i), r = wrap(i + 1), row = (o: number): number => sum[o + l]! + 2 * sum[o + k]! + sum[o + r]!;
      out[at + k] = Math.round(255 * Math.min(1, Math.max(0, (row(up) + 2 * row(at) + row(down)) / 16 * K.canopyGain)));
    }
  }
}

const sum = new Float32Array(n * n);
/** Trees came (1) or went (-1): the cover map follows. */
export function changeCanopy(records: Float32Array, sign: 1 | -1): void {
  splatCanopy(sum, canopy.image.data as unknown as Uint8Array, n, K.canopyM, records, sign, K.crownM);
  canopy.needsUpdate = true;
}
