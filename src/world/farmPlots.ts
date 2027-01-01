/* farmPlots.ts - terraced vegetable fields: which plot a point is in, what grows there, and every plant of a square.
 * Purpose: CPU twin of shaders/ground/groundFarm.wgsl, so the cabbages stand on the beds the ground is painted with.
 * Inputs: FARM_V1 (config/ground/groundSurface.ts), the share of fields a satellite saw (HeightField.fieldsAt).
 * Outputs: CROP, farmSites() -> the stride-6 records (x, y, z, yaw, scale, variant) of world/scatter/groundSites.ts.
 * Invariants: gsHash and gsNoise repeat groundSurfaceLib.wgsl to the bit of the lattice; same square = same plants.
 * How to change safely: change the WGSL twin in the same commit. */
import { FARM_V1 as F } from '../config/ground/groundSurface';
import type { HeightField } from './height/height';

/** Crops by their order in FARM_V1.crops; the fourth is a field lying bare. */
export const CROP = { cabbage: 0, potato: 1, leek: 2 } as const;
export type Crop = keyof typeof CROP;

function gsHash(px: number, py: number): [number, number] {
  let x = (Math.imul(px | 0, 1597334677) + Math.imul(py | 0, 3812015801)) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 2246822519) >>> 0;
  const y = Math.imul(x ^ (x >>> 13), 3266489917) >>> 0;
  return [(x >>> 8) / 16777215, ((y ^ (y >>> 16)) >>> 8) / 16777215];
}
function gsNoise(x: number, y: number): number {
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
  const h = (p: number, q: number): number => gsHash(p, q)[0];
  const lo = h(i, j) * (1 - u) + h(i + 1, j) * u, hi = h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u;
  return lo * (1 - v) + hi * v;
}
const fract = (v: number): number => v - Math.floor(v);
const bend = (x: number, z: number): [number, number] => {
  const k = 1 / F.warpCellM;
  return [(gsNoise(x * k + 3.5, z * k + 3.5) - 0.5) * F.warpM, (gsNoise(x * k + 31.5, z * k + 31.5) - 0.5) * F.warpM];
};
const C = Math.cos(F.turnRad), S = Math.sin(F.turnRad), [W, D] = F.plotM;

/** Plot frame -> world: the bend depends on the world point, so it is found by a few rounds of substitution. */
function toWorld(qx: number, qz: number): [number, number] {
  const tx = qx * C - qz * S, tz = qx * S + qz * C;
  let x = tx, z = tz;
  for (let i = 0; i < 7; i++) { const b = bend(x, z); x = tx - b[0]; z = tz - b[1]; }
  return [x, z];
}

export interface FarmSitesOpts {
  readonly crop: Crop;
  /** x0, z0, x1, z1 */
  readonly extent: readonly [number, number, number, number];
  /** metres between two plants of a bed */
  readonly stepM: number;
}

/** Every plant of one crop in a square: along the middle of each bed of the plots that grow it. */
export function farmSites(height: Pick<HeightField, 'heightAt' | 'fieldsAt'>, o: FarmSitesOpts): Float32Array {
  const [x0, z0, x1, z1] = o.extent, out: number[] = [];
  const fields = height.fieldsAt?.bind(height);
  const some = [[x0, z0], [x1, z0], [x0, z1], [x1, z1], [(x0 + x1) / 2, (z0 + z1) / 2]].some(([x, z]) => fields && fields(x!, z!) > 0.2);
  if (!fields || !some) return new Float32Array();
  const box = [[x0, z0], [x1, z0], [x0, z1], [x1, z1]].map(([x, z]) => [x! * C + z! * S, z! * C - x! * S]);
  const reach = (k: number, far: boolean): number => far ? Math.max(...box.map((b) => b[k]!)) + F.warpM : Math.min(...box.map((b) => b[k]!)) - F.warpM;
  for (let row = Math.floor(reach(1, false) / D); row <= Math.floor(reach(1, true) / D); row++) {
    const slide = gsHash(row, 77)[0] * W;
    for (let ix = Math.floor((reach(0, false) + slide) / W); ix <= Math.floor((reach(0, true) + slide) / W); ix++) {
      const h = gsHash(ix + 211, row + 211);
      if (Math.min(3, Math.floor(h[0] * 4)) === CROP[o.crop]) plot(height, fields, o, out, ix, row, slide, h[1]);
    }
  }
  return new Float32Array(out);
}

function plot(height: Pick<HeightField, 'heightAt'>, fields: (x: number, z: number) => number, o: FarmSitesOpts, out: number[],
  ix: number, row: number, slide: number, luck: number): void {
  const long = fract(luck * 7) < 0.5, grown = 0.45 + 0.55 * fract(luck * 13), rim = F.edgeM + 0.2;
  const across = long ? D : W, along = long ? W : D, [x0, z0, x1, z1] = o.extent, steep = Math.tan(F.steepDeg[0] * Math.PI / 180);
  for (let b = 0; (b + 0.5) * F.bedM < across - rim; b++) {
    const u = (b + 0.5) * F.bedM;
    if (u < rim) continue;
    for (let k = 0, s = rim + 0.1; s < along - rim; k++, s += o.stepM) {
      const a = gsHash(ix * 131 + b, row * 197 + k), c = gsHash(ix * 89 + k, row * 61 + b);
      if (a[0] < 0.05) continue; // one in twenty did not take
      const v = s + (a[1] - 0.5) * o.stepM * 0.3, w = u + (c[0] - 0.5) * 0.14;
      const [x, z] = toWorld(ix * W - slide + (long ? v : w), row * D + (long ? w : v));
      if (x < x0 || x >= x1 || z < z0 || z >= z1 || fields(x, z) + (luck - 0.5) * 0.3 < 0.52) continue;
      const y = height.heightAt(x, z);
      if (Math.hypot(height.heightAt(x + 2, z) - y, height.heightAt(x, z + 2) - y) / 2 > steep) continue;
      out.push(x, y, z, c[1] * 6.2832, grown * (0.82 + 0.36 * a[1]), 0);
    }
  }
}
