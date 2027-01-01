/* slopeKeyMap.ts - the terrain normals far trees are lit by, one texel per 16 m.
 * Purpose: one texture object for the whole session, so the TSL sampler binds it once.
 * Inputs: normals of the wrapped square round the player (workers/fieldJob.ts). Outputs: slopeKeyTex,
 *   installSlopeKeyNormals. Invariants: flat ground until the first bake; wraps like every world map.
 * How to change safely: the uv lives in tsl/slopeKeyTsl.ts. */
import * as THREE from 'three';
import { SPLAT_V1 } from '../../config/splat';

const n = SPLAT_V1.render.fieldTexelN;
export const slopeKeyTex = new THREE.DataTexture(new Uint8Array(n * n * 4).fill(255), n, n, THREE.RGBAFormat);
for (let i = 0, d = slopeKeyTex.image.data as Uint8Array; i < d.length; i += 4) d[i] = d[i + 1] = 128;
slopeKeyTex.colorSpace = THREE.NoColorSpace;
slopeKeyTex.minFilter = slopeKeyTex.magFilter = THREE.LinearFilter;
slopeKeyTex.wrapS = slopeKeyTex.wrapT = THREE.RepeatWrapping;
slopeKeyTex.needsUpdate = true;

export function installSlopeKeyNormals(data: Uint8Array): void {
  slopeKeyTex.image.data = data;
  slopeKeyTex.needsUpdate = true;
}
