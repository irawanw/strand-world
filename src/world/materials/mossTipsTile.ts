/* mossTipsTile.ts - the CPU bake of the moss cushion tips field (budget
 * fix,: walk_path GPU main 26 ms vs the 21 ms budget; the
 * multi-scale tips gradient put 15 `worleyDist` calls - 135 hash22 - inside
 * every near moss fragment, ~1.07 ms per worley set on the 3060).
 *
 * The tips field (`mossTips` in shaders/lib/hash.glsl: 9 cm cushions over
 * 4 cm shoots over 2 cm fuzz, weights 0.45/0.35/0.20) is a PURE lattice
 * noise - no seed, no world position dependence beyond the lattice - so it
 * tiles: the least common tile whose edge is an integer number of cells at
 * all three scales is 0.72 m (8 / 18 / 36 cells). The bake evaluates the
 * PERIODIC worley (lattice points hashed at `cell mod N`, so the tile wraps
 * seamlessly) on an N x N grid and the ground shader samples the tile like
 * any other texture - 5 bilinear fetches instead of 15 worleys, and AGENTS'
 * "CPU bakes once, GPU samples" rule holds (the same contract as the field
 * bake in workers/fieldJob.ts).
 *
 * Inputs:  nothing (pure constants). Output: Uint8Array TILE_N^2, texel
 * (i,j) = mossTips at ((i+0.5)/TILE_N * TILE_M, (j+0.5)/TILE_N * TILE_M),
 * quantised to [0,255]. Row 0 at z = 0- (the sampler never cares: the tile
 * is seamless in both axes).
 *
 * Invariants (mossTipsTile.test.ts): deterministic bytes; every byte in
 * [0,255]; the mean lands in the analytic band of a 3-scale tips mix; the
 * periodic worley is continuous across the tile edge (the lattice point
 * jitter wraps with the cell index, so no seam can appear).
 *
 * How to change safely: keep TILE_M an integer multiple of all three scales
 * (0.02/0.04/0.09) or the seam returns; raising TILE_N is free at draw time
 * (one 512^2 R8 tile) and costs the bake quadratically. The GLSL `mossTips`
 * stays in lib/hash.glsl as the reference formula; ground.glsl samples the
 * tile, so a formula change means re-baking (no code change) - and if the
 * scales change, TILE_M must change with them and uMossTipsInv follows
 * automatically from the exported TILE_M. */

import { hash22 } from '../scatter/grass';

/** Tile edge in metres: 8 x 9 cm = 18 x 4 cm = 36 x 2 cm = 0.72 m. */
export const TILE_M = 0.72;
/** Texels on a side: 1.4 mm per texel - the 2 cm fuzz gets ~14 texels, the
 * 1 cm bump step ~7, so bilinear resolves the gradient the shader reads. */
export const TILE_N = 512;

const SCALES: readonly [number, number][] = [
  [0.09, 0.45],
  [0.04, 0.35],
  [0.02, 0.2]
];

/** Worley distance to the nearest jittered lattice point, PERIODIC with
 * `cells` cells per axis: the 3x3 scan hashes `mod(cell, cells)`, so the
 * field repeats with period `cells` exactly. */
export function worleyPeriodic(x: number, z: number, cells: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  let d = 1e9;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ((ix + ox) % cells + cells) % cells;
      const cz = ((iz + oy) % cells + cells) % cells;
      const [jx, jy] = hash22(cx, cz);
      const vx = ox + jx - fx;
      const vy = oy + jy - fz;
      d = Math.min(d, vx * vx + vy * vy);
    }
  }
  return Math.sqrt(d);
}

/** Tips brightness at a world-relative position (metres) - the periodic twin
 * of `mossTips` in shaders/lib/hash.glsl (same weights, same pow curve). */
export function mossTipsAt(x: number, z: number): number {
  let t = 0;
  for (const [scaleM, w] of SCALES) {
    const cells = Math.round(TILE_M / scaleM);
    const d = worleyPeriodic(x / scaleM, z / scaleM, cells);
    const tip = 1 - Math.min(d, 1);
    t += w * tip * tip;
  }
  return t;
}

/** Bake the tile: n*n bytes, row-major, texel centres at (i+0.5)/n * TILE_M.
 * ~7 M hash22 calls, ~100 ms on one core - run once at material build. */
export function bakeTipsTile(n: number = TILE_N): Uint8Array {
  const out = new Uint8Array(n * n);
  const step = TILE_M / n;
  for (let j = 0; j < n; j++) {
    const z = (j + 0.5) * step;
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * step;
      out[j * n + i] = Math.round(255 * Math.min(1, Math.max(0, mossTipsAt(x, z))));
    }
  }
  return out;
}
