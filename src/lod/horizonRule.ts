/* horizonRule.ts - the P0.5 proof of concept of the "horizon rule"
 * (docs/SCALE_ARCHITECTURE.md 4.5): at its far edge an instance keeps its shape and
 * SINKS straight into the ground, base first, top last (the user's "ship from under
 * the horizon"), while its contrast fades toward the aerial colour (haze first). Each
 * instance starts sinking at its own coin inside the band, so a field thins with no
 * line; the coin decides WHEN, never per pixel - no screen door.
 *
 * `?hz=1` arms it; without it nothing here reaches a shader or a planner, so the
 * shipped page is byte-identical. This module is the first resident of src/lod/, the
 * future single owner of every distance (plan 4.3).
 * Kinds covered by the POC: the rock stream ('scatter') - flowers follow.
 * How to change safely: numbers live in HORIZON_RULE_V1 and reach GLSL only through
 * hzDefines(); the shader math is lib/horizonRule.glsl. */
import { pageSearch } from '../core/pageSearch';

export const HORIZON_RULE_V1 = {
  /** the share of an instance's band it takes to go under; the start inside the rest
   * of the band is the instance's coin, so a field goes under over the whole band */
  sinkShare: 0.5,
  /** how deep an instance sinks, metres per unit of instance scale (the rock scans are
   * up to ~2 m tall at scale 1; deeper only means it is gone earlier in its slot) */
  sinkDepthPerScale: 2.5,
  /** haze: the aerial path is stretched by (1 + hazeK x progress) while it leaves */
  hazeK: 2.0,
  /** small rocks leave at the crumb distance instead of being cut there: their band */
  crumbBandM: 15,
  /** the cell-stream kinds the POC covers (VegKindSpec.name) */
  streamKinds: ['scatter'] as readonly string[],
  /** flowers: how deep a plant sinks at its far edge, metres (taller than any forb) */
  flowerSinkM: 1.2,
  /** flowers: 3D heads drawn per species (one per STEM) once the head is the only form */
  flowerHeadCap: 4096
};

let armed: boolean | null = null;

/** Is the horizon-rule POC armed on this page (`?hz=1`)? Read once. */
export function hzOn(): boolean {
  if (armed === null) {
    const search = typeof window === 'undefined' ? '' : pageSearch();
    armed = new URLSearchParams(search).get('hz') === '1';
  }
  return armed;
}

/** Does the POC own this stream kind's far edge? */
export function hzStreamKind(name: string): boolean {
  return hzOn() && HORIZON_RULE_V1.streamKinds.includes(name);
}

/** The shader defines (empty when off, so the program text is unchanged). */
export function hzDefines(): Record<string, string> {
  if (!hzOn()) return {};
  const c = HORIZON_RULE_V1;
  const f = (v: number): string => v.toFixed(4);
  return {
    HZ_RULE: '',
    HZ_SINK_SHARE: f(c.sinkShare),
    HZ_SINK_DEPTH: f(c.sinkDepthPerScale),
    HZ_HAZE: f(c.hazeK),
    HZ_CRUMB_BAND: f(c.crumbBandM),
    HZ_FLOWER_SINK: f(c.flowerSinkM)
  };
}

/** One instance's own far edge, metres: a crumb (under `crumbAcrossM` across) leaves at
 * the crumb distance plus its band, everything else at the kind's draw edge. */
export function hzEdgeM(acrossM: number, cfg: { crumbCutoffM: number; crumbAcrossM: number; drawM: number }): number {
  if (cfg.crumbCutoffM > 0 && acrossM < cfg.crumbAcrossM) return cfg.crumbCutoffM + HORIZON_RULE_V1.crumbBandM;
  return cfg.drawM;
}

/** The crumb table a stream keeps instances by: under the rule a crumb leaves by sinking,
 * so it stays an instance through its own band past the crumb distance. */
export function hzKeepCfg<C extends { crumbCutoffM: number }>(hz: boolean, cfg: C): C {
  return hz ? { ...cfg, crumbCutoffM: cfg.crumbCutoffM + HORIZON_RULE_V1.crumbBandM } : cfg;
}

/** CPU mirror of lib/horizonRule.glsl hzLeave (debug/lodProbe.ts): [sink, haze]. */
export function hzLeaveCpu(x: number, z: number, d: number, edgeM: number, bandM: number): [number, number] {
  const c = HORIZON_RULE_V1;
  const t = Math.min(1, Math.max(0, (d - (edgeM - bandM)) / Math.max(bandM, 1e-3)));
  let h = (Math.imul(Math.floor(x * 4) >>> 0, 0x27d4eb2d) ^ Math.imul(Math.floor(z * 4) >>> 0, 0x165667b1)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  const start = ((h >>> 8) / 16777216) * (1 - c.sinkShare);
  const u = Math.min(1, Math.max(0, (t - start) / c.sinkShare));
  const s = u * u * (3 - 2 * u);
  return [s, Math.max(t, s)];
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
interface NearHeadBand { radiusM: number; fadeFromM: number; fadeToM: number; maxInstances?: number }

/** Flowers under the rule (boot, before any system exists): ONE head form at every
 * distance - each species' 3D head is drawn out to the field's far edge and its card
 * head never draws (the hand-off band moves past the edge), so a walk never sees a
 * head change form. The plant then leaves by sinking (forb.vert + forb/headPlace.glsl).
 * No-op unless `?hz=1`. */
export function applyHorizonRuleFlowers(farM: number, heads: readonly NearHeadBand[]): void {
  if (!hzOn()) return;
  for (const h of heads as Mutable<NearHeadBand>[]) {
    h.radiusM = farM + 0.5;
    h.fadeFromM = farM + 1;
    h.fadeToM = farM + 2;
    if (h.maxInstances !== undefined) h.maxInstances = HORIZON_RULE_V1.flowerHeadCap;
  }
}
