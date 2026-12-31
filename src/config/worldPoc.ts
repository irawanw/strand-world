/* worldPoc.ts - the 1 km x 1 km SmartImposter-method proof square (plan world_poc_plan.md B2).
 * Purpose: one square of the REAL game world (same sky/sun/sea/post) that holds water, meadow and
 * slope. `?poc=1` parks the walker in it, removes the OLD veg INSIDE the square only, and (P2+)
 * plants the new pack pipeline. Outside the square the game is byte-identical.
 * Inputs: none (static config) + the `?poc` URL flag. Outputs: square bounds, 4 judge cameras, and
 * `pocExcludes(x,z)` — the one shared predicate every old-veg emitter calls.
 * Invariants: pure, deterministic; the square is axis-aligned in world XZ; `pocExcludes` is a
 * strict inside test (a point on the edge is NOT excluded, so the ring outside is stable).
 * How to change safely: bounds/cams live here; keep the exclude test in ONE place — the cell
 * planner, grass bucket and forb cells all import it, so counts and buffers stay in lockstep. */
import type { Pose } from '../app/poses';
import { urlParam } from '../core/urlQuery';

export const WORLD_POC = {
  /** centre on the verified sea_shore gate (-2950,-700): sand meets water at seaLevel 0, with
   *  flat meadow and a rising slope inland. A 1 km square around it holds both land and water. */
  x0: -3450,
  z0: -1200,
  size: 1000,
  /** Old-veg exclusion: skip an instance whose centre is inside the square. */
  enabled: false as boolean
} as const;

/** real is the DEFAULT on every URL (root, /play, /preview); only `?real=0` boots
 *  the old game. `?poc=1` still arms the square on any host. */
export function realMode(): boolean {
  // GC3: cached URL reader - this sits on the per-instance gate path (5.9 s/10 s
  // of URLSearchParams self time in GC2). Node reads null -> false, as before.
  if (typeof location === 'undefined' && typeof window === 'undefined') return false;
  return urlParam('real') !== '0';
}

export function pocOn(): boolean {
  if (typeof location === 'undefined' && typeof window === 'undefined') return false;
  return realMode() || urlParam('poc') === '1';
}

/** The pack grove is around the hero oak (the spawn's subject), not the POC square.
 *  Old scatter TREES inside this disc are rejected so the pack impostors have no doubles.
 *  Understory (grass/forbs/bushes) is untouched — real mode keeps the live ground cover. */
export function packGroveExcludes(x: number, z: number): boolean {
  if (!realMode()) return false;
  const dx = x + 1828, dz = z + 4014;
  return dx * dx + dz * dz < 420 * 420;
}

/** True if the old veg instance at world (x,z) sits inside the POC square and must be removed.
 *  Strict `<` on both axes: a point exactly on the edge stays (stable ring outside). */
export function pocExcludes(x: number, z: number): boolean {
  if (!pocOn()) return false;
  return x > WORLD_POC.x0 && x < WORLD_POC.x0 + WORLD_POC.size
      && z > WORLD_POC.z0 && z < WORLD_POC.z0 + WORLD_POC.size;
}

/** The 4 SmartImposter views, parked inside the square (plan B2). y values are ground-referenced
 *  from the verified sea_shore terrain; the harness may nudge them after the P1 baseline. */
export const POC_CAMS: Record<string, Pose> = {
  // REAL SHIP fallback: all judge cams sit in the VERIFIED oak-meadow content region
  // (-1828,-4000), not the empty shoreline of the P1 baseline square.
  // ground at the forest edge
  poc_ground: { x: -1800, z: -3990, yaw: -0.6, pitch: -0.05, eyeM: 1.7, timeOfDay: 0.45 },
  // meadow with grass + flowers in the foreground, oak ahead
  poc_meadow: { x: -1835, z: -3980, yaw: 0.2, pitch: 0.05, eyeM: 1.7, timeOfDay: 0.45 },
  // aerial over the oaks
  poc_aerial: { x: -1820, z: -4000, y: 100, yaw: 0, pitch: -1.25, timeOfDay: 0.45 },
  // single oak in frame — REAL MODE HAS NO MESH FOREST YET (forest density lands with pack wiring)
  poc_oak: { x: -1850, z: -4000, yaw: -0.5, pitch: 0.0, eyeM: 2, timeOfDay: 0.45 },
  // REAL SHIP X-ready default spawn: verified oak meadow, forest edge, daylight
  poc_real: { x: -1828, z: -3984, yaw: 0, pitch: 0.2, eyeM: 2, timeOfDay: 0.45 },
  // FW1: the forest-lab eye (user cam u1 from tools/golden_cams_user_u1.json),
  // addressable with `?pocCam=u1` so the forest=0 reference arm boots at the
  // SAME spot from step 0 - streamer history must match for the pixel pair.
  u1: { x: -1815.3, z: -4043.3, y: 12.8, yaw: 2.9630, pitch: -0.6550, timeOfDay: 8.40 / 24 }
};

/** Set at boot when ?poc=1 so `pocExcludes` does not re-read the URL every instance (T: hot path). */
export function armPoc(): void {
  (WORLD_POC as { enabled: boolean }).enabled = pocOn();
}

/** TRUE once a restored live understory kind is allowed back inside the square (real ship T3-T5).
 *  Set by the URL flag per kind so each restore lands as its own commit + plate. */
export function understoryRestored(kind: 'grass' | 'forb' | 'bush'): boolean {
  if (!realMode()) return false;
  const q = urlParam('restore');
  return q === null ? true : q.split(',').includes(kind);
}

/** Cached form used by the hot reject paths; `pocExcludes` reads the flag once per call otherwise. */
export function pocExcludesArmed(x: number, z: number): boolean {
  if (!WORLD_POC.enabled) return false;
  return x > WORLD_POC.x0 && x < WORLD_POC.x0 + WORLD_POC.size
      && z > WORLD_POC.z0 && z < WORLD_POC.z0 + WORLD_POC.size;
}
