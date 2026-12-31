/* lodManager.ts - P4: 3-state instance LOD for the placed pack plants (plan C4).
 *
 * States: Impostor(0) -> Both(1) -> Mesh(2) as the camera approaches. The planner's port of
 * renderer.rs:1629-1690: a = (lod - band/2)*ls, b = (lod + band/2)*ls; hysteresis h1 = 0.5*ls,
 * h2 = 2*ls. Only plants within reach are candidates; each gets a VISIT STAMP so the O(n²) scan is
 * replaced by a grid lookup. A state change marks its variant dirty; the caller rebuilds only those
 * variant buckets (T26). The shader dissolve is driven by (a,b) in the impostor material, so the
 * CPU state only decides which copies DRAW — the fade itself stays continuous (no pop).
 *
 * Invariants: a plant can only move ONE state per step (no skipping Mesh<->Impostor); `active`
 * holds Mesh|Both only; deterministic for a given camera sequence.
 * How to change safely: band/lod/hysteresis are tunables in LOD_MANAGER_V1 — one line each. */
import { INSTANCE_STRIDE, I } from './placeSquare';

export const enum S { Impostor = 0, Both = 1, Mesh = 2 }
export const LOD_MANAGER_V1 = { lod: 50, band: 12, cellM: 64, maxLodScale: 1.2 };

export interface LodManager {
  /** current state per instance index */
  state: Uint8Array;
  /** indices currently drawn as Mesh or Both */
  active: Int32Array;
  /** variants whose state changed on the last step (rebuild only these) */
  dirtyVariants: number[];
  /** number of state changes last step */
  changes: number;
  step(camX: number, camZ: number, cfg?: Partial<typeof LOD_MANAGER_V1>): void;
}

/** lod_scale from SmartImposter catalog.rs lod_for (height/16 clamped). */
export function lodScaleForHeight(height: number): number {
  return Math.max(0.25, Math.min(1.2, height / 16));
}

/** One hysteresis transition (one state per step, no Mesh<->Impostor skip). */
function nextState(cur: number, d: number, ap: number, bp: number, h1: number, h2: number): number {
  if (cur === S.Mesh && d > ap - h1) return S.Both;
  if (cur === S.Impostor && d < bp + h1) return S.Both;
  if (cur === S.Both && d < ap - h2) return S.Mesh;
  if (cur === S.Both && d > bp + h2) return S.Impostor;
  return cur;
}

export function createLodManager(instances: Float32Array, variantHeights: readonly number[]): LodManager {
  const n = instances.length / INSTANCE_STRIDE;
  const state = new Uint8Array(n); // all start as Impostor
  const a = new Float32Array(n), b = new Float32Array(n), ls = new Float32Array(n);
  const visited = new Int32Array(n);
  const active: number[] = [];
  let stamp = 0;

  // Per-variant thresholds precomputed once.
  const scaleByVariant = variantHeights.map(lodScaleForHeight);
  for (let i = 0; i < n; i++) {
    const v = instances[i * INSTANCE_STRIDE + I.VARIANT]! | 0;
    const s = scaleByVariant[v] ?? 1;
    ls[i] = s;
  }

  // Spatial grid of instance indices (64 m cells).
  const cellM = LOD_MANAGER_V1.cellM;
  const cells = new Map<number, number[]>();
  const key = (cx: number, cz: number): number => cx * 100003 + cz;
  for (let i = 0; i < n; i++) {
    const o = i * INSTANCE_STRIDE;
    const cx = Math.floor(instances[o + I.X]! / cellM), cz = Math.floor(instances[o + I.Z]! / cellM);
    const k = key(cx, cz);
    const cell = cells.get(k) ?? [];
    cell.push(i);
    cells.set(k, cell);
  }

  const mgr: LodManager = {
    state, active: new Int32Array(0), dirtyVariants: [], changes: 0,
    step(camX, camZ, cfg = {}) {
      const lod = cfg.lod ?? LOD_MANAGER_V1.lod;
      const band = cfg.band ?? LOD_MANAGER_V1.band;
      const maxLs = cfg.maxLodScale ?? LOD_MANAGER_V1.maxLodScale;
      for (let i = 0; i < n; i++) { a[i] = (lod - band * 0.5) * ls[i]!; b[i] = (lod + band * 0.5) * ls[i]!; }
      stamp++;
      const reach = (lod + band) * maxLs + 4;
      const rc = Math.ceil(reach / cellM);
      const ccx = Math.floor(camX / cellM), ccz = Math.floor(camZ / cellM);
      const dirty = new Set<number>();
      let changed = 0;
      active.length = 0;
      for (let dz = -rc; dz <= rc; dz++) for (let dx = -rc; dx <= rc; dx++) {
        const cell = cells.get(key(ccx + dx, ccz + dz));
        if (!cell) continue;
        for (const p of cell) {
          if (visited[p] === stamp) continue;
          visited[p] = stamp;
          const o = p * INSTANCE_STRIDE;
          const ddx = instances[o + I.X]! - camX, ddz = instances[o + I.Z]! - camZ;
          const d = Math.hypot(ddx, ddz);
          const h1 = 0.5 * ls[p]!, h2 = 2 * ls[p]!;
          const ap = a[p]!, bp = b[p]!;
          const next = nextState(state[p]!, d, ap, bp, h1, h2);
          if (next !== state[p]!) {
            state[p] = next; changed++;
            dirty.add(instances[o + I.VARIANT]! | 0);
          }
          if (next !== S.Impostor) active.push(p);
        }
      }
      mgr.active = Int32Array.from(active);
      mgr.dirtyVariants = [...dirty].sort((x, y) => x - y);
      mgr.changes = changed;
    }
  };
  return mgr;
}
