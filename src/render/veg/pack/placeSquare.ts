/* placeSquare.ts - P3a: deterministic plant placement for the 1 km proof square.
 *
 * Port of SmartImposter world.rs:846-935 (plan C3). Pure TS, no three.js, no terrain LOD mesh:
 * the caller supplies `heightAt(x,z)` (the CPU height field) and `waterAt(x,z)` (default seaLevel).
 * One jittered grid per layer, integer PCG hashing (not fract(sin), which varies by driver), and a
 * weighted composition from DATA (no species names as code branches). Same seed => byte-identical
 * instance arrays. Trees are emitted first; their crown discs add cover for the understory weights.
 *
 * Invariants: deterministic; every emitted point is inside the square and on dry ground; the
 * instance array is a flat Float32Array of stride INSTANCE_STRIDE so a worker can transfer it.
 * How to change safely: tuning lives in PLACEMENT_V1; a change invalidates all masks/plates. */
import { WORLD_POC } from '../../../config/worldPoc';
import { WATER_V1 } from '../../../config/water';

export const INSTANCE_STRIDE = 12;
/** x, y, z, yaw, scale, upX, upY, upZ, seed, tint, kindIndex, variant */
export const enum I { X = 0, Y = 1, Z = 2, YAW = 3, SCALE = 4, UX = 5, UY = 6, UZ = 7, SEED = 8, TINT = 9, KIND = 10, VARIANT = 11 }

export interface Layer {
  id: string;
  step: number;
  /** pack family kind name */
  kindIndex: number;
  variants: number;
  keep: number;
  height: [number, number];
}

export const PLACEMENT_V1: { layers: Layer[]; treeStep: number; oakVariants: number; treeKeep: number } = {
  treeStep: 14,
  oakVariants: 3,
  treeKeep: 0.62,
  layers: [
    { id: 'shrub', step: 3.4, kindIndex: 1, variants: 2, keep: 0.5, height: [0.9, 1.6] },
    { id: 'fern', step: 2.1, kindIndex: 1, variants: 2, keep: 0.18, height: [0.8, 1.4] },
    { id: 'grass', step: 2.3, kindIndex: 2, variants: 3, keep: 0.72, height: [0.4, 0.8] },
    { id: 'flower', step: 2.3, kindIndex: 3, variants: 3, keep: 0.26, height: [0.3, 0.6] }
  ]
};

/** Integer PCG hash (shared.glsl pcg spirit): deterministic across drivers. */
export function hash3(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca6b) ^ Math.imul(seed | 0, 0xc2b2ae35);
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export interface PlaceOptions {
  seed: number;
  heightAt: (x: number, z: number) => number;
  /** default: height < seaLevelM. Return true for water cells (skipped). */
  waterAt?: (x: number, z: number) => boolean;
  /** composition weight multiplier per layer id (DATA from the planner); default 1. */
  weights?: Record<string, number>;
}

export interface PlaceResult {
  /** flat instance records, INSTANCE_STRIDE floats each */
  instances: Float32Array;
  /** instance count */
  count: number;
  counts: Record<string, number>;
  /** FNV of the instance bytes — the same seed must give the same hash. */
  hash: string;
}

const COVER_CELL_M = 8;

/** Spatial hash of tree centres so crown cover is O(nearby trees), not O(all trees). */
function coverGrid(trees: Float32Array): Map<number, number[]> {
  const grid = new Map<number, number[]>();
  for (let i = 0; i < trees.length / INSTANCE_STRIDE; i++) {
    const o = i * INSTANCE_STRIDE;
    const key = Math.floor(trees[o + I.X]! / COVER_CELL_M) * 100003 + Math.floor(trees[o + I.Z]! / COVER_CELL_M);
    const cell = grid.get(key) ?? [];
    cell.push(i);
    grid.set(key, cell);
  }
  return grid;
}

function crownCover(x: number, z: number, trees: Float32Array, grid: Map<number, number[]>): number {
  const cx = Math.floor(x / COVER_CELL_M), cz = Math.floor(z / COVER_CELL_M);
  let cover = 0;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const cell = grid.get((cx + dx) * 100003 + (cz + dz));
    if (!cell) continue;
    for (const i of cell) {
      const o = i * INSTANCE_STRIDE;
      const ddx = x - trees[o + I.X]!, ddz = z - trees[o + I.Z]!;
      const r = 3.2 * trees[o + I.SCALE]!;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 < r * r) cover = Math.max(cover, 1 - Math.sqrt(d2) / r);
    }
  }
  return Math.min(1, cover);
}

function emit(
  out: number[], kindIndex: number, kindName: string, counts: Record<string, number>,
  x: number, y: number, z: number, yaw: number, scale: number,
  upY: number, seed: number, tint: number, variant: number
): void {
  out.push(x, y - 0.03, z, yaw, scale, 0, upY, 0, seed, tint, kindIndex, variant);
  counts[kindName] = (counts[kindName] ?? 0) + 1;
}

/** Place all plants in the POC square. Pure; call from a worker with a height-field callback. */
export function placeSquare(o: PlaceOptions): PlaceResult {
  const { x0, z0, size } = WORLD_POC;
  const water = o.waterAt ?? ((x: number, z: number) => o.heightAt(x, z) < WATER_V1.seaLevelM);
  const counts: Record<string, number> = {};
  const out: number[] = [];

  // Trees first (their canopy drives the understory cover).
  const tn = Math.floor(size / PLACEMENT_V1.treeStep);
  const trees: number[] = [];
  for (let gz = 0; gz < tn; gz++) for (let gx = 0; gx < tn; gx++) {
    const h = (k: number): number => hash3(gx, gz, k + o.seed);
    if (h(1) > PLACEMENT_V1.treeKeep) continue;
    const x = x0 + (gx + 0.5 + (h(2) - 0.5) * 0.9) * PLACEMENT_V1.treeStep;
    const z = z0 + (gz + 0.5 + (h(3) - 0.5) * 0.9) * PLACEMENT_V1.treeStep;
    if (water(x, z)) continue;
    const y = o.heightAt(x, z);
    const yaw = h(4) * Math.PI * 2, scale = 0.7 + h(5) * 0.6;
    const variant = Math.floor(h(6) * PLACEMENT_V1.oakVariants);
    emit(trees, 0, 'k0', counts, x, y, z, yaw, scale, 1, h(7), (gx + 3 * gz) % 7, variant);
  }
  const treeArr = new Float32Array(trees);
  const cover = coverGrid(treeArr);

  // Understory layers, each a jittered grid; cover from the trees gates shrubs/ferns.
  for (let li = 0; li < PLACEMENT_V1.layers.length; li++) {
    const L = PLACEMENT_V1.layers[li]!;
    const n = Math.floor(size / L.step);
    const ki = L.kindIndex;
    for (let gz = 0; gz < n; gz++) for (let gx = 0; gx < n; gx++) {
      const h = (k: number): number => hash3(gx, gz, k + li * 100 + o.seed);
      const x = x0 + (gx + 0.5 + (h(1) - 0.5) * 0.9) * L.step;
      const z = z0 + (gz + 0.5 + (h(2) - 0.5) * 0.9) * L.step;
      if (water(x, z)) continue;
      const treeCover = crownCover(x, z, treeArr, cover);
      const weight = (o.weights?.[L.id] ?? 1) * L.keep * (L.id === 'shrub' ? 0.4 + 0.6 * treeCover : 1 - 0.35 * treeCover);
      if (h(3) > Math.min(weight, 0.97)) continue;
      const y = o.heightAt(x, z);
      const yaw = h(4) * Math.PI * 2, scale = 0.7 + h(5) * 0.6;
      const variant = Math.floor(h(6) * L.variants);
      const upY = L.id === 'grass' || L.id === 'flower' ? 1 : 1; // tilt via terrain normal in P3b
      emit(out, ki, `k${ki}`, counts, x, y, z, yaw, scale, upY, h(7), (gx + 3 * gz) % 7, variant);
    }
  }

  // Trees first in the final array so L0 (nearest / most important) comes first.
  const all = new Float32Array(treeArr.length + out.length);
  all.set(treeArr, 0); all.set(out, treeArr.length);
  let hv = 2166136261;
  const bytes = new Uint8Array(all.buffer);
  for (let i = 0; i < bytes.length; i++) { hv ^= bytes[i]!; hv = Math.imul(hv, 16777619); }
  return { instances: all, count: all.length / INSTANCE_STRIDE, counts, hash: (hv >>> 0).toString(16).padStart(8, '0') };
}
