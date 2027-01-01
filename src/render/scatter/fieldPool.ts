/* fieldPool.ts - HAB H2c: pool of P mesh slots over stand + field trees.
 * Purpose: give NEAR field trees the same L0-L3 mesh tiers the stand has, without growing
 *   the per-frame work with the 177k field. A slot changes tree only while its current tree
 *   is settled at L4 (the SI forestSlots invariant), and decider state is keyed by TREE id
 *   in a Map so a tree keeps its fade progress across slot hand-offs.
 * B1: a mesh BUDGET - the N nearest trees (stand + field) are mesh; the stand's
 *   mesh->impostor band follows the N-th nearest tree's distance as the player moves.
 * Inputs: the stand Lod pool slots, the field mesh's id API, the budget N.
 * Outputs: update(cam), stats() (incl. budgetM), setEnabled(on) for same-load arms.
 * Invariants: searches scan only the 64 m cells around the eye, and only after the eye moved
 *   BUDGET_STEP_M or a slot was freed - never every frame; claims come from inside the budget
 *   ring only; a pool tree's field impostor carries the signed complement keep.
 * How to change safely: the budget is data (quality.meshBudget); re-bench before raising it. */
import { pageSearch } from '../../core/pageSearch';
import type * as THREE from 'three';
import { initialLod, lodWeights, type LodState } from '../../lod/decider';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';
import { farKeepOf, type StandLod } from '../shared/forestLod';
import { I } from '../shared/instLayout';

/** Append P parked slots to the stand's placement records. Parked trees sit at 1e7 m at
 *  L4, so the boot settle never draws a phantom tree at the origin. */
export function extendPoolData(data: Float32Array, count: number): { data: Float32Array; size: number } {
  if (count <= 0) return { data, size: 0 };
  const out = new Float32Array((data.length / I.STRIDE + count) * I.STRIDE);
  out.set(data);
  for (let i = data.length / I.STRIDE; i < data.length / I.STRIDE + count; i++) {
    const o = i * I.STRIDE;
    out[o] = 1e7; out[o + 2] = 1e7;
    out[o + I.ROT] = 1; out[o + I.PARAMS] = 1; out[o + I.PARAMS + 1] = 1;
    out[o + I.PARAMS + 2] = 12;
  }
  return { data: out, size: count };
}

export interface FieldPoolApi {
  nearest(x: number, z: number, count: number, exclude: Set<number>, maxR: number,
    take?: (id: number) => boolean): Array<{ id: number; d: number }>;
  /** K4: the variant layer of a field tree (one pool per layer). */
  layerOf(id: number): number;
  record(id: number): Float32Array;
  center(id: number): [number, number, number];
  setKeep(id: number, keep: number): void;
}

/** B1: the mesh-tree budget = pool slots (quality.meshBudget; ?meshBudget=N is the A/B arm). */
export function meshBudget(): number {
  const arm = Number(new URLSearchParams(pageSearch()).get('meshBudget') ?? NaN);
  return arm > 0 ? arm : FOREST_WALK_LAB.quality.meshBudget;
}

/** B1: farthest a budget tree is searched for, metres (beyond it everything is impostor). */
const BUDGET_MAX_M = 400;
/** B1: recompute the budget distance after the eye moved this far, metres. */
const BUDGET_STEP_M = 3;
/** B1: mesh->impostor band as multiples of the budget distance (outside the jitter). */
const BAND_IN = 1.12, BAND_OUT = 1.2;

/** HAB B1: the distance of the `budget`-th nearest tree among stand + field around (x, z). */
function budgetDistance(field: FieldPoolApi, stand: ReadonlyArray<readonly number[]>,
  x: number, z: number, budget: number): number {
  const d = field.nearest(x, z, budget, new Set(), BUDGET_MAX_M).map((v) => v.d);
  for (const c of stand) d.push(Math.hypot(c[0]! - x, c[2]! - z));
  d.sort((a, b) => a - b);
  return d.length >= budget ? d[budget - 1]! : BUDGET_MAX_M;
}

/** K4: one pool per planted variant. `take` = this pool's trees (its layer); `ring` = the stand
 *  centres every pool's budget ring counts, so all pools share ONE ring: the `budget` nearest
 *  trees of any variant are mesh, each drawn by its own variant's pool. */
export function createFieldPool(stand: StandLod, field: FieldPoolApi,
  budget: number, opts: { take: (id: number) => boolean; ring: ReadonlyArray<readonly number[]> }): { update(cam: THREE.Vector3): void;
    stats(): { slots: Array<{ id: number; level: number; from: number; t: number; x: number; z: number }>; swaps: number; budgetM: number };
    setEnabled(on: boolean): void } {
  const { start, size } = stand.poolInfo();
  const slotTree = new Int32Array(size).fill(-1);
  const states = new Map<number, LodState>();
  const standCentres = opts.ring;
  let swaps = 0, enabled = true, budgetM = BUDGET_MAX_M, lastX = Infinity, lastZ = Infinity, dirty = true;

  const release = (j: number): void => {
    const id = slotTree[j]!;
    if (id < 0) return;
    states.set(id, stand.poolState(start + j));
    stand.parkPoolSlot(start + j);
    field.setKeep(id, 1);
    slotTree[j] = -1; swaps++; dirty = true;
  };

  const update = (cam: THREE.Vector3): void => {
    if (!enabled) return;
    // B1: the mesh->impostor distance follows the budget-th nearest tree (stand + field).
    if (Math.hypot(cam.x - lastX, cam.z - lastZ) > BUDGET_STEP_M) {
      lastX = cam.x; lastZ = cam.z;
      budgetM = budgetDistance(field, standCentres, cam.x, cam.z, budget); dirty = true;
      // The slot count already caps the mesh trees at the budget, so the band sits just
      // OUTSIDE the ring: a slotted tree turns mesh below BAND_IN x (1 - 10 % hysteresis),
      // i.e. everywhere inside the ring (measured: band AT the ring left 88 of 300 at L4).
      stand.setFarBand(budgetM * BAND_IN, budgetM * BAND_OUT);
    }
    // A slot changes tree only while its tree is settled L4 AND outside the budget ring, so a
    // released tree is never the next candidate (claims come from inside the ring only).
    const releaseM = budgetM * BAND_IN + 2;
    for (let j = 0; j < size; j++) {
      const id = slotTree[j]!;
      if (id < 0) continue;
      const st = stand.poolState(start + j);
      states.set(id, st); // state belongs to the tree, never to the slot
      const w = lodWeights(st, 5);
      // Same keep as a stand tree: a fade between two mesh levels hides the impostor.
      field.setKeep(id, farKeepOf(w, st.to));
      const c = stand.poolCentre(start + j);
      if (Math.hypot(c[0] - cam.x, c[2] - cam.z) > releaseM && st.to === 4 && st.t >= 1) release(j);
    }
    const free: number[] = [];
    for (let j = 0; j < size; j++) if (slotTree[j]! < 0) free.push(j);
    if (!free.length || !dirty) return;
    dirty = false;
    const exclude = new Set<number>();
    for (let j = 0; j < size; j++) if (slotTree[j]! >= 0) exclude.add(slotTree[j]!);
    const cand = field.nearest(cam.x, cam.z, free.length, exclude, budgetM, opts.take);
    for (let k = 0; k < free.length && k < cand.length; k++) {
      const id = cand[k]!.id;
      const st = states.get(id) ?? initialLod(4); // fade L4 -> mesh, never a pop
      stand.setPoolTree(start + free[k]!, field.record(id), field.center(id), st);
      slotTree[free[k]!] = id;
      field.setKeep(id, 1); swaps++;
    }
  };

  return {
    update,
    stats: () => ({ slots: Array.from({ length: size }, (_, j) => {
      const id = slotTree[j]!, st = stand.poolState(start + j), c = stand.poolCentre(start + j);
      return { id, level: st.to, from: st.from, t: +st.t.toFixed(3), x: +c[0].toFixed(2), z: +c[2].toFixed(2) };
    }), swaps, budgetM }),
    setEnabled: (on) => {
      enabled = on;
      if (!on) for (let j = 0; j < size; j++) release(j);
    }
  };
}
