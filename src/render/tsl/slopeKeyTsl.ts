/* slopeKeyTsl.ts - FLY CP7 B2: far PT trees take their ground's sun-to-up irradiance.
 * The terrain darkens by its own normal (hemi(nT) + K * max(nT.L, 0)); a tree's leaf
 * normal points up, so beyond the shadow cascades it keeps the full sun. This module
 * bakes a world-space RGBA8 terrain normal field (1024^2 over the DEM = ~16 m texels,
 * 4 MB) from the same CPU height field the terrain is built from, then returns the
 * luma-weighted terrain irradiance ratio against flat ground:
 *   eT   = Y(mix(ground, sky, nT.y*0.5+0.5) + key * max(dot(nT, L), 0))
 *   eUp  = Y(sky + key * max(L.y, 0))
 *   ratio = mix(1, clamp(eT / max(eUp, 1e-3), 0.40, 1.0), 0.85)
 * The 0.40 floor and 0.85 soften keep dark-face crowns from collapsing below
 * their ground into near-black specks.
 * The same U light colours/direction the terrain reads via TERRAIN_TSL nodes are used,
 * never copies. The eye fade smoothstep(120, 180 m) keeps the ratio 1 near the camera
 * (the cascades already shadow the mesh and impostor identically there); ?slopeKey=0
 * returns ratio 1 for A/B. Both impostorBlendTsl and ptMaterials call
 * terrainLightRatioAt so the mesh and its far impostor stay one plant.
 * Invariants: the default texture is flat up (128,128,255), so an unbaked page gets
 * ratio 1; vertex callers sample mip 0 explicitly (no derivatives in a vertex stage).
 * How to change safely: keep slopeNormals' encoding and the TSL decode together;
 * the bake runs once per seed in the oakSites worker (bakeSlopeKeyMap is the fallback). */
import * as THREE from 'three';
import { texture, float, vec3, dot, mix, smoothstep, length, max, clamp, sqrt } from 'three/tsl';
import { sceneUniform } from '../shared/sceneUniform';
import type { Node } from 'three/webgpu';
import { TERRAIN_TSL } from './terrainSharedTsl';
import { bakeSlopeNormals } from '../../world/height/slopeNormals';

const SLOPE_RATIO_ON = typeof location === 'undefined'
  || new URLSearchParams(location.search).get('slopeKey') !== '0';
const LUMA = vec3(0.2126, 0.7152, 0.0722);

const blank = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
blank.minFilter = THREE.LinearFilter;
blank.magFilter = THREE.LinearFilter;
blank.generateMipmaps = false;
blank.needsUpdate = true;
const slopeTex = texture(blank);
const origin = sceneUniform(new THREE.Vector2(-8192, -8192));
const invSize = sceneUniform(1 / 16384);

/** Install the world-space terrain normal map baked by bakeSlopeKeyMap. */
export function setSlopeKeyMap(tex: THREE.Texture, minX: number, minZ: number, sizeM: number): void {
  (slopeTex as unknown as { value: THREE.Texture }).value = tex;
  origin.value.set(minX, minZ);
  invSize.value = 1 / Math.max(sizeM, 1);
}

/** Build the GPU texture from a baked normal byte block and install it. */
export function installSlopeKeyNormals(data: Uint8Array, n: number,
  minX: number, minZ: number, maxX: number, maxZ: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  setSlopeKeyMap(tex, minX, minZ, Math.max(maxX - minX, maxZ - minZ));
  return tex;
}

/** Bake the normal field from heightAt over [minX,minZ,maxX,maxZ] on the main
 *  thread (fallback; the live PT path gets the same bake from pt.worker). */
export function bakeSlopeKeyMap(heightAt: (x: number, z: number) => number,
  minX: number, minZ: number, maxX: number, maxZ: number, n = 1024): THREE.DataTexture {
  const { data } = bakeSlopeNormals(heightAt, minX, minZ, maxX, maxZ, n);
  return installSlopeKeyNormals(data, n, minX, minZ, maxX, maxZ);
}

/** Terrain irradiance ratio (relative to flat up-facing ground) at a tree origin. */
export function terrainLightRatioAt(xz: Node<'vec2'>, eye: Node<'vec3'>): Node<'float'> {
  if (!SLOPE_RATIO_ON) return float(1);
  const uv = xz.sub(origin).mul(invSize);
  const s = (slopeTex.sample(uv) as unknown as { level(l: Node<'float'>): Node<'vec4'> }).level(float(0));
  const nx = s.x.mul(2).sub(1), nz = s.y.mul(2).sub(1);
  const ny = sqrt(max(float(1).sub(nx.mul(nx)).sub(nz.mul(nz)), float(0)));
  const n = vec3(nx, ny, nz);
  const L = TERRAIN_TSL.keyDir;
  const sky = TERRAIN_TSL.skyColor, ground = TERRAIN_TSL.groundColor, key = TERRAIN_TSL.keyColor;
  const eT = dot(mix(ground, sky, ny.mul(0.5).add(0.5)).add(key.mul(max(dot(n, L), 0))), LUMA);
  const eUp = dot(sky.add(key.mul(max(L.y, 0))), LUMA);
  const raw = clamp(eT.div(max(eUp, float(1e-3))), float(0.40), float(1.0));
  const ratio = mix(float(1), raw, float(0.85));
  const fade = smoothstep(float(120), float(180), length(eye.xz.sub(xz)));
  return mix(float(1), ratio, fade);
}
