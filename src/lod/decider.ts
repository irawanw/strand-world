/* decider.ts - OAK3-LOD L1: the ONE place that picks a tree's level and drives its slow fade.
 *
 * Purpose: turn a camera distance into four level weights. Every change is a 2 s smoothstep
 * cross-fade (user's HARD RULE): both levels are drawn for the whole fade, no frame jumps, no
 * pop, and a camera that stops mid-fade still finishes it. Hysteresis stops chatter on the edge.
 * Inputs: distance, dt, the three pixel-rule bands and a fade duration from the row.
 * Outputs: LodState { settled, from, to, t } and weights[4] summing to 1.
 * Invariants: weights are continuous in time; t only moves when a transition is active;
 * a transition always completes even if the camera holds still.
 * How to change safely: tune the row, not the easing - L4's no-pop gate measures this curve. */
import { edgeWindow } from './pixelRule';

export interface LodState {
  /** the level the fade ends on, and the one it started from. */
  readonly settled: number;
  readonly from: number;
  readonly to: number;
  /** 0..1 progress of the active fade (1 when settled). */
  readonly t: number;
}

export function initialLod(level = 0): LodState {
  return { settled: level, from: level, to: level, t: 1 };
}

function smooth(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/** Distance -> level with hysteresis on every band edge. Uses `settled` so a half-finished
 *  fade is not reversed by a tiny camera move back across the same edge. */
export function targetLevel(d: number, state: LodState, bands: ReadonlyArray<{ startM: number; endM: number }>, hysteresis: number): number {
  let level = state.settled;
  // Walk outward first, then inward: bands are ordered near -> far.
  for (let i = 0; i < bands.length; i++) {
    if (d > edgeWindow(bands[i]!, hysteresis).hiM) level = Math.max(level, i + 1);
  }
  for (let i = bands.length - 1; i >= 0; i--) {
    if (d < edgeWindow(bands[i]!, hysteresis).loM) level = Math.min(level, i);
  }
  return Math.max(0, Math.min(bands.length, level));
}

/** Advance the decider by dt seconds. `fadeS` is clamped to >= 1.5 (user's hard rule). */
export function advanceLod(state: LodState, d: number, dt: number,
  bands: ReadonlyArray<{ startM: number; endM: number }>, hysteresis: number, fadeS: number): LodState {
  return advanceLodTo(state, targetLevel(d, state, bands, hysteresis), dt, fadeS);
}

/** Advance toward an EXPLICIT target with the same slow fade (used by the lab's ?lod pin).
 *  R10: a retarget DURING a fade must never restart it at t=0 - that made the half-shown
 *  level jump to full in one frame (pop). Reverse the same fade when walking back (smooth()
 *  is symmetric: smooth(1-t)=1-smooth(t)), otherwise finish the active fade and remember
 *  the new target in `settled` for the next one. Both paths keep the weights continuous. */
export function advanceLodTo(state: LodState, target: number, dt: number, fadeS: number): LodState {
  const step = Math.max(0, dt) / Math.max(1.5, fadeS);
  if (state.to !== target) {
    if (state.t < 1 && state.from !== state.to) {
      if (target === state.from)
        return { settled: target, from: state.to, to: state.from, t: 1 - state.t };
      const t = Math.min(1, state.t + step);
      return t >= 1 ? { settled: target, from: state.to, to: target, t: 0 }
        : { settled: target, from: state.from, to: state.to, t };
    }
    return { settled: target, from: state.to, to: target, t: step >= 1 ? 1 : step };
  }
  if (state.t >= 1) return state;
  // The target is back on `to`: any pending target remembered in `settled` is stale (the
  // camera returned), so finishing this fade must NOT start another one toward it.
  const t = Math.min(1, state.t + step);
  return t < 1 ? { settled: target, from: state.from, to: state.to, t }
    : { settled: target, from: target, to: target, t: 1 };
}

/** Level weights: one level outside a fade, two during it, smoothstep-eased both ways.
 *  `levels` is 4 by default (the mesh stand); HAB H1 passes 5 so L4 is the impostor.
 *  Extra slots stay exactly zero when no tree reaches them, so the default build is unchanged. */
export function lodWeights(state: LodState, levels = 4): number[] {
  const w = new Array<number>(Math.max(4, levels)).fill(0);
  if (state.from === state.to || state.t >= 1) { w[state.to] = 1; return w; }
  const e = smooth(state.t);
  w[state.from] = 1 - e;
  w[state.to] = e;
  return w;
}

/** Stable per-element stagger: a hash in [0,1) spreads a level's elements across the 2 s so
 *  only a few change per frame. Never uses Math.random - same (seed, id) gives the same time. */
export function fadeDelay(seed: number, id: number): number {
  let h = (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(id + 1, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
