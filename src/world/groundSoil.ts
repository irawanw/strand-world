/* groundSoil.ts - CPU twin of render/tsl/groundSoilTsl.ts: where the meadow opens to soil.
 * Purpose: the blades (atlas + near tile density) and the feet read the same bare-soil
 * field the terrain shader paints and hollows.
 * Inputs: world x/z (metres), the splat's ground moisture 0..1. Outputs: soil 0..1
 *   (1 = bare), the blade share that stays, the hollow in metres.
 * Invariants: fieldNoise == gNoiseTsl (hash.glsl hash22); numbers from GROUND_SOIL_V1.
 * How to change safely: change both twins in one commit; groundSoil.test.ts pins the CPU. */
import { smoothstep } from '../core/math';
import { GROUND_SOIL_V1 as S } from '../config/ground/groundSurface';
import { fieldNoise, hash22 } from './scatter/grassField';

const oct = (x: number, z: number, k: number): number => {
  const o = S.octaves[k]!;
  return o.w * fieldNoise(x / o.cellM + o.off, z / o.cellM + o.off);
};

/** The crater of this cell: distance / radius, and the radius (0 = none here). The whole
 * bowl fits its cell, so one cell answers. */
export function craterAt(x: number, z: number): { d: number; r: number } {
  const c = S.crater;
  const ix = Math.floor(x / c.cellM), iz = Math.floor(z / c.cellM);
  const [u, v] = hash22(ix + 101, iz + 57);
  const [p, q] = hash22(ix + 733, iz + 311);
  if (p >= c.share) return { d: 9, r: 0 };
  const r = c.radiusM[0] + (c.radiusM[1] - c.radiusM[0]) * q * q;
  const m = c.radiusM[1] * 1.7;
  const cx = ix * c.cellM + m + u * (c.cellM - 2 * m), cz = iz * c.cellM + m + v * (c.cellM - 2 * m);
  return { d: Math.hypot(x - cx, z - cz) / r, r };
}

/** 1 where the ground is bare; the fringe (thinEdge wide) runs into the grass. */
export function soilAt(x: number, z: number, moisture: number): number {
  const early = S.thinEdge;
  const s = oct(x, z, 0) + oct(x, z, 1) + oct(x, z, 2);
  const region = fieldNoise(x / S.regionM + 11.3, z / S.regionM + 11.3) - 0.5;
  const wet = smoothstep(S.moist[0], S.moist[1], moisture);
  const cut = S.cutDry + (S.cutWet - S.cutDry) * wet + region * S.regionSwing;
  // a crater is open to its (ragged) rim on dry ground; a damp one stays under grass
  const crater = (1.05 + (s - 0.5) * 1.2 - craterAt(x, z).d) * 0.3 - wet * 0.5;
  const field = Math.max(s - cut, crater);
  return smoothstep(-S.edge[0] - early, S.edge[1], field);
}

/** Share of the blades that stand at a place. Open soil belongs to gentle ground: past
 * `gentleDeg` the rock field takes over (shaders/ground/groundSurface.wgsl). */
export const soilGrassShare = (x: number, z: number, moisture: number, slopeDeg: number): number =>
  1 - (1 - S.tuftShare) * soilAt(x, z, moisture) * (1 - smoothstep(S.gentleDeg[0], S.gentleDeg[1], slopeDeg));

/** The hollows the open ground sits in: shallow scours and craters with a low rim, metres. */
export function soilDipCpu(x: number, z: number): number {
  const w = S.octaves[0].w + S.octaves[1].w;
  const dip = -S.dipM * smoothstep(S.dipBand[0], S.dipBand[1], (oct(x, z, 0) + oct(x, z, 1)) / w);
  const { d, r } = craterAt(x, z);
  if (d > 1.7) return dip;
  const bowl = (1 - smoothstep(0, 1, d)) * S.crater.depth;
  const rim = smoothstep(0.7, 1.05, d) * (1 - smoothstep(1.05, 1.7, d)) * S.crater.rim;
  return dip + (rim - bowl) * r;
}
