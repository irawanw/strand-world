/* lodProbe.ts - OAK3-LOD L1: the lab's distance -> level probe, kept out of main.ts.
 * A ?lod pin is a TARGET, not a jump: every change still plays the same slow fade (HARD RULE). */
import { advanceLod, advanceLodTo, initialLod, lodWeights } from '../../lod/decider';
import type { PixelRuleRow } from '../../lod/pixelRule';

export interface LodProbe {
  update(cam: { x: number; y: number; z: number }, dtSeconds?: number): void;
  setOverride(level: string): void;
  info(): { override: string; level: number; fadeS: number; weights: number[]; state: { from: number; to: number; t: number } };
}

export function createLodProbe(q: URLSearchParams,
  bands: ReadonlyArray<{ startM: number; endM: number }>, row: PixelRuleRow,
  focus: () => [number, number, number]): LodProbe {
  let override = q.get('lod') ?? '';
  let state = initialLod(override ? Number(override) : 0);
  let last = performance.now();
  return {
    update(cam, dtSeconds) {
      const f = focus();
      const d = Math.hypot(cam.x - f[0], cam.y - f[1], cam.z - f[2]);
      const now = performance.now(), dt = dtSeconds ?? Math.min(0.1, (now - last) / 1000);
      last = now;
      state = override ? advanceLodTo(state, Number(override), dt, row.fadeS)
        : advanceLod(state, d, dt, bands, row.hysteresis, row.fadeS);
    },
    setOverride(level) { override = level === 'auto' ? '' : level; },
    info() {
      return { override: override || 'auto', level: override ? Number(override) : state.to,
        fadeS: row.fadeS, weights: lodWeights(state).map((w) => +w.toFixed(3)),
        state: { from: state.from, to: state.to, t: +state.t.toFixed(3) } };
    },
  };
}
