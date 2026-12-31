/* cloudLabDetail.ts - tileable 3D Worley fBm detail tile for A3 edge erosion.
 * Purpose: deterministic 32^3 RGBA8 tiling detail volume (Schneider & Vos 2015,
 * "The Real-time Volumetric Cloudscapes of Horizon Zero Dawn", sec. "Detail
 * noise": Worley fBm erodes the base density near cloud edges, giving crisp
 * cauliflower billows instead of smooth 131 m voxel blobs).
 * Inputs: seed + purpose tag (core/rng.ts, deterministic).
 * Outputs: { data: Uint8Array(32^3 * 4), bakeMs } with R/G/B = Worley octaves
 *   at 4/8/16 cells per tile and A = weighted fBm (0.55/0.30/0.15).
 * Invariants: periodic in all 3 axes (cell coordinates wrap mod frequency),
 *   so textureSampleLevel with repeat addressing has no seams; bake runs once
 *   at boot (< 200 ms) and is uploaded to a 3D rgba8unorm texture.
 * How to change safely: keep DETAIL_SIZE a power of two and frequencies <=
 *   DETAIL_SIZE / 2; update the sampler period in webgpuLayer.wgsl together. */
import { rand, hashString } from '../../../core/rng';

export const CLOUD_LAB_DETAIL_SIZE = 32;
const OCTAVES = [4, 8, 16] as const;
const WEIGHTS = [0.55, 0.30, 0.15] as const;

/** One periodic Worley F1 octave evaluated on a 32^3 tile. */
function worleyOctave(size: number, freq: number, seed: number): Float32Array {
  const points = new Float32Array(freq * freq * freq * 3);
  for (let cz = 0; cz < freq; cz++) {
    for (let cy = 0; cy < freq; cy++) {
      for (let cx = 0; cx < freq; cx++) {
        const i = (cz * freq * freq + cy * freq + cx) * 3;
        points[i] = cx + 0.15 + 0.70 * rand(seed, 1, cx, cy, cz);
        points[i + 1] = cy + 0.15 + 0.70 * rand(seed, 2, cx, cy, cz);
        points[i + 2] = cz + 0.15 + 0.70 * rand(seed, 3, cx, cy, cz);
      }
    }
  }
  const out = new Float32Array(size * size * size);
  const inv = freq / size;
  for (let z = 0; z < size; z++) {
    const pz = (z + 0.5) * inv;
    const iz = Math.floor(pz);
    for (let y = 0; y < size; y++) {
      const py = (y + 0.5) * inv;
      const iy = Math.floor(py);
      for (let x = 0; x < size; x++) {
        const px = (x + 0.5) * inv;
        const ix = Math.floor(px);
        let best = 1e9;
        for (let oz = -1; oz <= 1; oz++) {
          const cz = ((iz + oz) % freq + freq) % freq;
          for (let oy = -1; oy <= 1; oy++) {
            const cy = ((iy + oy) % freq + freq) % freq;
            for (let ox = -1; ox <= 1; ox++) {
              const cx = ((ix + ox) % freq + freq) % freq;
              const i = (cz * freq * freq + cy * freq + cx) * 3;
              // Periodic coordinates: feature point in wrapped cell (cx,cy,cz)
              // shifted back to the unwrapped neighbourhood of the sample cell.
              const wx = px - (points[i]! - cx + (ix + ox));
              const wy = py - (points[i + 1]! - cy + (iy + oy));
              const wz = pz - (points[i + 2]! - cz + (iz + oz));
              const d2 = wx * wx + wy * wy + wz * wz;
              if (d2 < best) best = d2;
            }
          }
        }
        out[(z * size + y) * size + x] = 1 - Math.min(1, Math.sqrt(best) * 1.45);
      }
    }
  }
  return out;
}

/** Bake the tileable 32^3 detail volume once; returns bytes + CPU bake ms. */
export function bakeDetailTile(seed: number): { data: Uint8Array; bakeMs: number } {
  const t0 = performance.now();
  const size = CLOUD_LAB_DETAIL_SIZE;
  const n = size * size * size;
  const oct = OCTAVES.map((f, i) => worleyOctave(size, f, hashString('cloudDetail') ^ seed ^ (i * 7919)));
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    let fbm = 0;
    for (let o = 0; o < 3; o++) {
      const v = Math.max(0, Math.min(1, oct[o]![i]!));
      data[i * 4 + o] = Math.round(v * 255); // RGBA byte write; index is in bounds
      fbm += WEIGHTS[o]! * v;
    }
    data[i * 4 + 3] = Math.round(Math.max(0, Math.min(1, fbm)) * 255);
  }
  return { data, bakeMs: performance.now() - t0 };
}
