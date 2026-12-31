/* forestFarArms.ts - HAB H1: the ?far=1 arm's data and one-time setup.
 * Purpose: keep the L4 band, the URL A/B override and the per-tree signed-keep array in one
 *   place, so buildForestLod's per-frame path stays short and the flag-absent path is exact.
 * Inputs: the page query and FOREST_WALK_LAB.quality.farBand.
 * Outputs: FarArms { on, band, keeps, seeded, withFar(), seed() }.
 * Invariants: `on` is false when ?far is absent -> keeps null, withFar a no-op; the band
 *   is data (never a typed distance); the same hysteresis/jitter as other bands is applied
 *   by the caller's decider. No Math.random, no three.js scene access.
 * How to change safely: edit quality.farBand, not the decider or the bucket writer. */
import * as THREE from 'three';
import { initialLod, targetLevel, type LodState } from '../../lod/decider';
import { edgeWindow } from '../../lod/pixelRule';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';

export interface FarArms {
  readonly on: boolean;
  readonly band: { startM: number; endM: number };
  /** true when ?farBand pinned the band (the budget then never moves it). */
  readonly pinned: boolean;
  readonly keeps: Float32Array | null;
  /** HAB B1: the budget's mesh->impostor distance (ignored when pinned). */
  setBand(startM: number, endM: number): void;
  seeded: boolean;
  bandAt(s: number): { startM: number; endM: number };
  /** The far band is DATA at 31-46 m, i.e. BELOW the cluster band. The generic
   *  targetLevel's inward loop assumes bands are distance-ordered and would clamp a
   *  tree at 31-46 m back to L2, so L4 needs its own target rule. */
  target(d: number, state: LodState, bands: ReadonlyArray<{ startM: number; endM: number }>,
    hysteresis: number, s: number): number;
  seed(eye: THREE.Vector3, camera: THREE.Camera | null, states: LodState[],
    centres: ReadonlyArray<readonly [number, number, number]>, jitter: readonly number[],
    n: number, bands: ReadonlyArray<{ startM: number; endM: number }>, hysteresis: number, s: number, pin: string): void;
}

export function makeFarArms(query: URLSearchParams | null, n: number): FarArms {
  // HAB H2a: ?field=1 implies far=1 everywhere, including the decider - otherwise stand
  // trees stay in L2/L3 and a fade bucket can exceed its 100-instance buffer.
  const on = query?.get('far') === '1' || query?.get('field') === '1';
  let band: { startM: number; endM: number } = { ...FOREST_WALK_LAB.quality.farBand };
  const q = query?.get('farBand')?.split(',').map(Number);
  const pinned = !!(on && q && q.length === 2 && Number.isFinite(q[0]) && Number.isFinite(q[1])
    && q[0]! > 0 && q[0]! < q[1]!);
  if (pinned) band = { startM: q![0]!, endM: q![1]! };
  const self: FarArms = {
    on, band, pinned, keeps: on ? new Float32Array(n) : null, seeded: !on,
    setBand(startM, endM) { if (!this.pinned) { this.band.startM = startM; this.band.endM = endM; } },
    bandAt(s) { return { startM: this.band.startM * s, endM: this.band.endM * s }; },
    target(d, state, bands, hysteresis, s) {
      const base = Math.min(3, targetLevel(d, state, bands, hysteresis));
      const w = edgeWindow(this.bandAt(s), hysteresis);
      if (state.settled === 4 || d > w.hiM) return d < w.loM ? base : 4;
      return base;
    },
    seed(eye, camera, states, centres, jitter, count, bands, hysteresis, s, pin) {
      // HAB H1: settle at the first REAL camera frame, never at the world origin
      // (origin-seeding would arm L4 on every tree for the first frame).
      if (this.seeded || !camera) return;
      this.seeded = true;
      for (let i = 0; i < count; i++) {
        const c = centres[i]!;
        const d = Math.hypot(eye.x - c[0], eye.y - c[1], eye.z - c[2]) * (1 + jitter[i]!);
        states[i] = initialLod(pin ? Number(pin) : this.target(d, initialLod(0), bands, hysteresis, s));
      }
    }
  };
  return self;
}
