/* bakeMask.ts - P3b: the 1 m ground mask over the proof square (plan C3 / SmartImposter A6).
 *
 * 1024² RGBA8: R = crown cover (splatted tree discs), G = wet (distance to water + hollow),
 * B = dry (sun-facing slope), A = understory density (splatted understory records). Pure TS:
 * given the placement result and a height probe it produces a flat byte array for a DataTexture.
 * Invariants: deterministic; texel (i,j) maps to the square at x0 + (i+0.5)*size/N.
 * How to change safely: the channel meaning is the P6 ground shader's contract — change both. */
import { WORLD_POC } from '../../../config/worldPoc';
import { WATER_V1 } from '../../../config/water';
import { INSTANCE_STRIDE, I, type PlaceResult } from './placeSquare';

export const MASK_N = 1024;

export interface MaskOptions {
  placement: PlaceResult;
  heightAt: (x: number, z: number) => number;
  seaLevel?: number;
}

/** Bake the 1024² RGBA8 mask. Returns linear bytes (row-major, texel 0 = square's west/south). */
export function bakeMask(o: MaskOptions): Uint8Array {
  const { x0, z0, size } = WORLD_POC;
  const N = MASK_N, sea = o.seaLevel ?? WATER_V1.seaLevelM;
  const step = size / N;
  const out = new Uint8Array(N * N * 4);
  const data = o.placement.instances;
  const count = o.placement.count;

  // Splat plant discs into R (trees) and A (understory) using additive-then-clamp stamps.
  const cover = new Float32Array(N * N), under = new Float32Array(N * N);
  for (let i = 0; i < count; i++) {
    const p = i * INSTANCE_STRIDE;
    const isTree = data[p + I.KIND]! === 0;
    const radius = isTree ? 3.2 * data[p + I.SCALE]! : 1.25 * data[p + I.SCALE]!;
    const cx = (data[p + I.X]! - x0) / step, cz = (data[p + I.Z]! - z0) / step;
    const rx = radius / step;
    const x0i = Math.max(0, Math.floor(cx - rx)), x1i = Math.min(N - 1, Math.ceil(cx + rx));
    const z0i = Math.max(0, Math.floor(cz - rx)), z1i = Math.min(N - 1, Math.ceil(cz + rx));
    const target = isTree ? cover : under;
    for (let z = z0i; z <= z1i; z++) for (let x = x0i; x <= x1i; x++) {
      const d = Math.hypot(x - cx, z - cz) / rx;
      if (d >= 1) continue;
      const v = (1 - d) * (isTree ? 0.9 : 0.5);
      const idx = z * N + x;
      target[idx] = Math.min(1, target[idx]! + v);
    }
  }

  const sun = { x: 0.42, z: 0.31 }; // low sun; sun-facing slope gets more dry
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const wx = x0 + (x + 0.5) * step, wz = z0 + (z + 0.5) * step;
    const h = o.heightAt(wx, wz);
    const idx = z * N + x, o4 = idx * 4;
    // wet: near/below sea level or in a local hollow (height below the 3-cell neighbourhood mean)
    const hL = o.heightAt(wx - 2 * step, wz), hR = o.heightAt(wx + 2 * step, wz);
    const hD = o.heightAt(wx, wz - 2 * step), hU = o.heightAt(wx, wz + 2 * step);
    const hollow = Math.max(0, (hL + hR + hD + hU) * 0.25 - h);
    const wet = Math.min(1, Math.max(0, (sea + 1.5 - h) * 0.3) + hollow * 0.7);
    // dry: sun-facing slope
    const gx = (hR - hL) / (4 * step), gz = (hU - hD) / (4 * step);
    const facing = Math.max(0, -(gx * sun.x + gz * sun.z));
    const dry = Math.min(1, facing * 2.2);
    out[o4] = Math.round(cover[idx]! * 255);
    out[o4 + 1] = Math.round(wet * 255);
    out[o4 + 2] = Math.round(dry * 255);
    out[o4 + 3] = Math.round(under[idx]! * 255);
  }
  return out;
}

/** Simple deterministic 32-bit hash of the mask bytes (gate: same seed => same mask). */
export function maskHash(mask: Uint8Array): string {
  let h = 2166136261;
  for (let i = 0; i < mask.length; i++) { h ^= mask[i]!; h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
