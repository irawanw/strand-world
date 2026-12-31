/* scene.ts - deterministic plant fields for the RT lab (playbook §4.1 + R1 REDO §4.8).
 * Output: Box layout Float32Array(n*8) = WGSL Box (bmin.xyz, plant, bmax.xyz, pad).
 * Three scene modes:
 *   (default) `makePlants(n)` - uniform random boxes on WORLD_POC (the old R1 scene).
 *   `makePolicyScene(cx,cz)` - SmartImposter A3/A4 densities + culls near the camera.
 *   `makeWorldScene(cx,cz)` - 6 km radius with 1/4^k ring thinning past 1.5 km.
 * Invariants: deterministic (hashed value noise, no Math.random); plant id = index;
 *   cull distances and keeps come from world_poc_plan.md A3/A4, not invented.
 * How to change safely: keep the keep-probabilities/cull radii in SCENE_POLICY; the
 *   planner owns those numbers.
 */
import { WORLD_POC } from '../config/worldPoc';
import { fbm, hash3 } from '../world/noise/hashNoise';

export interface SceneBuild { box: Float32Array; counts: Record<string, number> }

export { hash3 };

/** SmartImposter A3/A4: grid steps, keeps and cull radii (metres). */
export const SCENE_POLICY = {
  treeStep: 5.5, treeKeep: 0.6, treeForestScale: 60, treeH: [8, 14], treeR: [3, 5],
  shrubStep: 3.4, shrubKeepForest: 0.12, shrubKeepOpen: 0.55, shrubCull: 700,
  fernStep: 2.1, fernKeep: 0.45,
  grassStep: 2.3, grassKeep: 0.9, grassCull: 150,
  underRadius: 700, treeRadius: 3000, seed: 0x50524f4c
} as const;

/** Write one box into `out` at index `i`; returns i+1. */
function put(out: Float32Array, i: number, x: number, z: number, h: number, r: number): number {
  const o = i * 8;
  out.set([x - r, 0, z - r], o);
  new Uint32Array(out.buffer)[o + 3] = i;
  out.set([x + r, h, z + r], o + 4);
  return i + 1;
}

/** One grid layer: jittered slots, keep by a predicate, optional radius cull. */
function layer(
  out: Float32Array, start: number, cx: number, cz: number, step: number, radius: number,
  keep: (x: number, z: number, ix: number, iz: number) => boolean,
  size: (ix: number, iz: number) => [number, number]
): number {
  const n = Math.ceil(radius / step);
  let i = start;
  for (let iz = -n; iz <= n; iz++) for (let ix = -n; ix <= n; ix++) {
    const x = cx + (ix + 0.9 * (hash3(ix, iz, 1) - 0.5)) * step;
    const z = cz + (iz + 0.9 * (hash3(ix, iz, 2) - 0.5)) * step;
    if ((x - cx) ** 2 + (z - cz) ** 2 > radius * radius) continue;
    if (!keep(x, z, ix, iz)) continue;
    const [h, r] = size(ix, iz);
    i = put(out, i, x, z, h, r);
  }
  return i;
}

/** HAB H2a: the ONE tree-site generator. SI's makePolicyScene (box h/r) and the habitat's
 *  forestRecords (world placement) consume this exact sequence, so the two cannot drift.
 *  Callback form avoids allocating ~284k objects and keeps makePolicyScene's buffer writes
 *  byte-for-byte identical to the old `layer(raw, ...)` call. */
function policyTrees(cx: number, cz: number,
  emit: (x: number, z: number, h: number, r: number, ix: number, iz: number) => void): void {
  const P = SCENE_POLICY;
  const n = Math.ceil(P.treeRadius / P.treeStep);
  for (let iz = -n; iz <= n; iz++) for (let ix = -n; ix <= n; ix++) {
    const x = cx + (ix + 0.9 * (hash3(ix, iz, 1) - 0.5)) * P.treeStep;
    const z = cz + (iz + 0.9 * (hash3(ix, iz, 2) - 0.5)) * P.treeStep;
    if ((x - cx) ** 2 + (z - cz) ** 2 > P.treeRadius ** 2) continue;
    if (!(fbm(x / P.treeForestScale, z / P.treeForestScale, P.seed) > 0.5)) continue;
    if (!(hash3(ix, iz, 3) < P.treeKeep)) continue;
    emit(x, z,
      P.treeH[0] + hash3(ix, iz, 11) * (P.treeH[1] - P.treeH[0]),
      P.treeR[0] + hash3(ix, iz, 12) * (P.treeR[1] - P.treeR[0]), ix, iz);
  }
}

/** HAB H2a: the game spawn / SI centre. Shared so SI and the habitat site the same forest. */
export const FOREST_CENTRE: [number, number] = [-1815.3, -4043.3];
/** HAB H2a: pack variant used by the field until more variants are approved. */
export const FAR_TREE_VARIANT = 3;
export const FOREST_RECORD_STRIDE = 6;

export interface ForestRecordsOpts {
  centreXZ?: readonly [number, number];
  seaLevel?: number;
  /** true = skip this site (habitat uses the stand footprint + one crown gap). */
  cut?: (x: number, z: number) => boolean;
}

/** HAB H2a: pure placement records shared by SI and the habitat - no three.js, no GL,
 *  no Math.random. Float32Array stride 6: x, y(heightAt ground), z, yaw, scale, variant,
 *  all in world metres. Deterministic from the same policy tree sites `makePolicyScene`
 *  uses; `seaLevel` drops water trees, `cut` removes the approved stand footprint.
 *  How to change safely: never change the hash seeds or the site loop here alone - both
 *  consumers read them through `policyTrees`. */
export function forestRecords(heightAt: (x: number, z: number) => number,
  opts: ForestRecordsOpts = {}): Float32Array {
  const cx = opts.centreXZ?.[0] ?? FOREST_CENTRE[0];
  const cz = opts.centreXZ?.[1] ?? FOREST_CENTRE[1];
  const cap = 1_200_000 * FOREST_RECORD_STRIDE;
  const out = new Float32Array(cap);
  let k = 0;
  policyTrees(cx, cz, (x, z, _h, _r, ix, iz) => {
    if (opts.cut?.(x, z)) return;
    const y = heightAt(x, z);
    if (opts.seaLevel !== undefined && y < opts.seaLevel) return;
    if (k >= cap / FOREST_RECORD_STRIDE) throw new Error('forestRecords overflow');
    const o = k * FOREST_RECORD_STRIDE;
    out[o] = x; out[o + 1] = y; out[o + 2] = z;
    out[o + 3] = hash3(ix, iz, 21) * Math.PI * 2; // yaw from the same site hash
    out[o + 4] = 1; // I.PARAMS of the stand: uTreeScale supplies the world scale
    out[o + 5] = FAR_TREE_VARIANT;
    k++;
  });
  return out.slice(0, k * FOREST_RECORD_STRIDE);
}

/** SmartImposter policy scene near the camera; counts per kind. */
export function makePolicyScene(cx: number, cz: number): SceneBuild {
  const P = SCENE_POLICY;
  const forest = (x: number, z: number): number => fbm(x / P.treeForestScale, z / P.treeForestScale, P.seed);
  const raw = new Float32Array(1_200_000 * 8); // capacity guard; real N printed
  let i = 0;
  const t0 = i;
  policyTrees(cx, cz, (x, z, h, r) => { i = put(raw, i, x, z, h, r); });
  const nTree = i - t0;
  const t1 = i;
  i = layer(raw, i, cx, cz, P.shrubStep, Math.min(P.shrubCull, P.underRadius),
    (x, z, ix, iz) => hash3(ix, iz, 4) < (forest(x, z) > 0.5 ? P.shrubKeepForest : P.shrubKeepOpen),
    (ix: number, iz: number) => [1.0 + hash3(ix, iz, 13) * 0.8, 1.0]);
  const nShrub = i - t1;
  const t2 = i;
  i = layer(raw, i, cx, cz, P.fernStep, P.underRadius,
    (x, z, ix, iz) => forest(x, z) > 0.5 && hash3(ix, iz, 5) < P.fernKeep,
    (ix: number, iz: number) => [0.6 + hash3(ix, iz, 14) * 0.4, 0.8]);
  const nFern = i - t2;
  const t3 = i;
  i = layer(raw, i, cx, cz, P.grassStep, P.grassCull,
    (_x, _z, ix, iz) => hash3(ix, iz, 6) < P.grassKeep,
    (ix: number, iz: number) => [0.4 + hash3(ix, iz, 15) * 0.3, 1.25]);
  const nGrass = i - t3;
  if (i > raw.length / 8) throw new Error(`policy scene overflow: ${i} boxes`);
  return { box: raw.slice(0, i * 8), counts: { tree: nTree, shrub: nShrub, fern: nFern, grass: nGrass, total: i } };
}

/** 6 km world: policy near, 1/4^k ring thinning on trees past 1.5 km. */
export function makeWorldScene(cx: number, cz: number): SceneBuild {
  const P = SCENE_POLICY;
  const R = 6000, RING = 750, KNEE = 1500;
  const forest = (x: number, z: number): number => fbm(x / P.treeForestScale, z / P.treeForestScale, P.seed);
  const raw = new Float32Array(900_000 * 8);
  let i = 0;
  const t0 = i;
  i = layer(raw, i, cx, cz, P.treeStep, R,
    (x, z, ix, iz) => {
      if (!(forest(x, z) > 0.5 && hash3(ix, iz, 3) < P.treeKeep)) return false;
      const d = Math.hypot(x - cx, z - cz);
      if (d <= KNEE) return true;
      const k = Math.floor((d - KNEE) / RING) + 1;
      return hash3(ix, iz, 7) < 1 / 4 ** k;
    },
    (ix, iz) => [
      P.treeH[0] + hash3(ix, iz, 11) * (P.treeH[1] - P.treeH[0]),
      P.treeR[0] + hash3(ix, iz, 12) * (P.treeR[1] - P.treeR[0])
    ]);
  const nTree = i - t0;
  const near = makePolicyScene(cx, cz);
  const total = i + near.counts.total! - near.counts.tree!; // trees already counted; add understory only
  if (total > raw.length / 8) throw new Error(`world scene overflow: ${total} boxes`);
  // Copy the policy scene's non-tree boxes, REMAPPING each plant id to its new index in
  // the world array (the ids are used by the raster->compute handoff; stale ids miss).
  const under = near.box.subarray(near.counts.tree! * 8, near.counts.total! * 8);
  const nu = new Uint32Array(raw.buffer);
  for (let k = 0; k < under.length / 8; k++) {
    const src = k * 8, dst = (i + k) * 8;
    for (let j = 0; j < 8; j++) raw[dst + j] = under[src + j]!;
    nu[dst + 3] = i + k;   // remapped id
  }
  return { box: raw.slice(0, total * 8),
    counts: { tree: nTree, shrub: near.counts.shrub!, fern: near.counts.fern!, grass: near.counts.grass!, total } };
}

/** Old uniform scene (kept for the throughput table / correctness plates). */
export function makePlants(n: number, seed = 1): Float32Array {
  const box = new Float32Array(n * 8);
  let s = seed >>> 0;
  const r = (): number => ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 4294967296);
  const side = WORLD_POC.size;
  for (let i = 0; i < n; i++) {
    const x = WORLD_POC.x0 + r() * side, z = WORLD_POC.z0 + r() * side;
    const tree = r() < 0.1;
    const h = tree ? 8 + r() * 6 : 0.5 + r() * 0.5;
    const rad = tree ? 3 + r() * 2 : 1.25;
    put(box, i, x, z, h, rad);
  }
  return box;
}
