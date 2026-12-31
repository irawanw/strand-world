/* plantOccMask.ts - PT.15 CP1b-occ: plant-occupancy mask for the grass vertex stage.
 * Purpose: blades make room for TreeGen ground plants (user: variation good, but
 * grass grew straight through every flower/bush). One R8 256x256 DataTexture,
 * 0.8 m/texel (+-102.4 m around the camera), origin snapped to whole texels so
 * the mask never swims; the grass vertex stage culls blade cores and shortens
 * the ring (grassMaterialTsl).
 * Inputs: groundSystem tile site records per species (stride 6: x,y,z,yaw,scale).
 * Outputs: the shared TSL uniforms the grass vertex stage samples (uOccTex,
 * uOccOrigin, uOccInvSize, uOccOn) plus occStats for the __GP counters.
 * Invariants:
 * - rastered ONLY on a ground-system slam (camera moved >= 4 m), never per frame;
 * - texels outside every footprint are 0, so clamp-to-edge reads 0 at the border
 *   and ?gocc=0 (uOccOn 0) leaves the sward byte-identical;
 * - moss never samples this mask (guarded in the grass glue).
 * How to change safely: footprint radius = (footK, default 0.35) * heightM * recordScale
 * (row data); keep window/texel size in step with the shader
 * uv math (uv = (xz - uOccOrigin) * uOccInvSize). */
import * as THREE from 'three';
import { texture } from 'three/tsl';
import { sceneUniform } from '../shared/sceneUniform';

export const OCC_TEXELS = 256;
export const OCC_TEXEL_M = 0.8;
/** Window half-size in metres (256 texels * 0.8 m / 2 = 102.4). */
export const OCC_HALF_M = (OCC_TEXELS / 2) * OCC_TEXEL_M;

const data = new Uint8Array(OCC_TEXELS * OCC_TEXELS);
export const occTexture = new THREE.DataTexture(data, OCC_TEXELS, OCC_TEXELS,
  THREE.RedFormat, THREE.UnsignedByteType);
occTexture.magFilter = THREE.LinearFilter;
occTexture.minFilter = THREE.LinearFilter;
occTexture.generateMipmaps = false;
occTexture.needsUpdate = true;

/** Sampled in the grass vertex stage (blade + near variants; never moss). */
export const uOccTex = texture(occTexture);
/** World xz of texel (0,0)'s corner; snapped to whole texels by the raster. */
export const uOccOrigin = sceneUniform(new THREE.Vector2(0, 0));
/** 1 / full window size in metres (uv = (xz - origin) * this). */
export const uOccInvSize = sceneUniform(1 / (2 * OCC_HALF_M));
/** ?gocc arm: 1 = occupancy on, 0 = mask reads as empty everywhere. */
export const uOccOn = sceneUniform(1);

/** Last-raster timing/counters (groundSystem mirrors ms into __GP.occMs). */
export const occStats = { ms: 0, rasters: 0, sites: 0 };

/** Debug handle (fastshot evalJs), like __GP/__GPSYS: raw texels + uniforms. */
(window as unknown as { __OCC?: unknown }).__OCC = { data, stats: occStats, origin: uOccOrigin, on: uOccOn };

export interface OccSiteSource {
  readonly spec: { readonly heightM: number; readonly footK?: number };
  readonly tiles: Map<string, Float32Array>;
}

/** Raster the occupancy discs of every tile site inside the texel-snapped window
 *  around (camX, camZ). tileKeys = the 256 m tiles intersecting the window. */
export function rasterPlantOcc(camX: number, camZ: number,
  sources: readonly OccSiteSource[], tileKeys: readonly string[]): void {
  const t0 = performance.now();
  const ox = Math.floor((camX - OCC_HALF_M) / OCC_TEXEL_M) * OCC_TEXEL_M;
  const oz = Math.floor((camZ - OCC_HALF_M) / OCC_TEXEL_M) * OCC_TEXEL_M;
  data.fill(0);
  let sites = 0;
  for (const st of sources) {
    const baseR = (st.spec.footK ?? 0.35) * st.spec.heightM;
    for (const k of tileKeys) {
      const t = st.tiles.get(k);
      if (!t) continue;
      for (let i = 0; i < t.length / 6; i++) {
        const x = t[i * 6]!, z = t[i * 6 + 2]!;
        const r = baseR * t[i * 6 + 4]!;
        // a 256 m tile is mostly outside the window: reject before any texel maths
        if (x + r < ox || z + r < oz || x - r > ox + 2 * OCC_HALF_M || z - r > oz + 2 * OCC_HALF_M) continue;
        // texel-space bounds of this disc, clamped to the window
        const x0 = Math.max(0, Math.floor((x - r - ox) / OCC_TEXEL_M));
        const x1 = Math.min(OCC_TEXELS - 1, Math.ceil((x + r - ox) / OCC_TEXEL_M));
        const z0 = Math.max(0, Math.floor((z - r - oz) / OCC_TEXEL_M));
        const z1 = Math.min(OCC_TEXELS - 1, Math.ceil((z + r - oz) / OCC_TEXEL_M));
        if (x1 < x0 || z1 < z0) continue;
        sites++;
        for (let tz = z0; tz <= z1; tz++) {
          const wz = oz + (tz + 0.5) * OCC_TEXEL_M;
          for (let tx = x0; tx <= x1; tx++) {
            const wx = ox + (tx + 0.5) * OCC_TEXEL_M;
            const d2 = (wx - x) * (wx - x) + (wz - z) * (wz - z);
            if (d2 >= r * r) continue;
            const d = Math.sqrt(d2);
            // soft disc: occ = smoothstep(r, 0.6r, d), max-merged
            const tt = Math.min(1, (r - d) / (0.4 * r));
            const v = Math.round(255 * tt * tt * (3 - 2 * tt));
            const idx = tz * OCC_TEXELS + tx;
            if (v > data[idx]!) data[idx] = v;
          }
        }
      }
    }
  }
  occTexture.needsUpdate = true;
  uOccOrigin.value.set(ox, oz);
  occStats.ms = performance.now() - t0;
  occStats.rasters++;
  occStats.sites = sites;
}
