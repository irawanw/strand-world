/* splatTable.ts - the rule table encoded for the GPU, plus its TS mirror.
 * Purpose: shaders/lib/splat.glsl must contain ARITHMETIC and no policy: no
 * Infinity, no "is this bound the domain minimum", no config lookups. This module
 * decides all of that once, on the CPU, and hands the shader flat arrays it can
 * index with a loop counter. The terrain material uploads these buffers
 * verbatim, so the shader and world/materials/splat.ts cannot drift by policy -
 * only by arithmetic, which `scoreFromTable` exists to catch.
 * Inputs: SPLAT_V1 + MATERIALS_V1 (or any table, for a test).
 * Outputs: `SplatTableGpu` (Float32Array buffers, ready for uniform arrays) and
 * `scoreFromTable` / `topFromTable`, the TS transcription of splatScore() and
 * splatTop() in the GLSL file.
 * Layout: four floats per layer in each buffer, component order
 * (slope, height, moisture, curvature) - the same order as MatRule's fields.
 * Invariants: an OPEN band side is encoded as softness 0 (membership 1 to the
 * end); an Infinity ceiling becomes 1e9 with softness 0, so the shader never
 * evaluates an Infinity; `scoreFromTable(q, t, i)` equals `materialScore(q, row)`
 * for every query - pinned by splatTable.test.ts, which is the whole point here.
 * How to change safely: new policy goes HERE, never in the GLSL. Adding a
 * component means a wider vec4 in shaders/lib/splat.glsl and in this encoder, then
 * re-run splatTable.test.ts (it sweeps the real table, not a fixture). */

import { smoothstep } from '../../core/math';
import { MATERIALS_V1, type MaterialDef } from '../../config/materials';
import { rowPrefer } from './realRows';
import { SPLAT_V1 } from '../../config/splat';
import type { SplatConfig } from '../../config/splatTypes';
import { bandSoftness, CURVATURE_MAX, CURVATURE_MIN, HEIGHT_FLOOR_M, MOISTURE_MAX, MOISTURE_MIN, SLOPE_MAX, SLOPE_MIN, type SplatQuery } from './splat';
import { finishTop } from './splatTop';

/** Component order inside each per-layer buffer (a `const`, not a `const enum`:
 * the build runs with isolatedModules). Exported for the binder and the tests. */
export const Band = { Slope: 0, Height: 1, Moisture: 2, Curvature: 3 } as const;

/** The ceiling a shader may safely hold: anything past it is "no ceiling". */
const OPEN_CEILING = 1e9;

export interface SplatTableGpu {
  /** 4 floats per layer, in `Band` order */
  readonly lo: Float32Array;
  readonly hi: Float32Array;
  /** the softness each side ACTUALLY gets: 0 = that side is open */
  readonly softLo: Float32Array;
  readonly softHi: Float32Array;
  readonly forestMin: Float32Array;
  readonly forestSoft: Float32Array;
  readonly prefer: Float32Array;
  /** SPLAT_V1.weightFloor: share of the winner a layer needs to survive */
  readonly floor: number;
  readonly layers: number;
}

/** Encode the table. Called once at material build; the buffers go into uniform
 * arrays and are never touched again. */
export function encodeSplatTable(
  cfg: SplatConfig = SPLAT_V1,
  table: readonly MaterialDef[] = MATERIALS_V1,
): SplatTableGpu {
  const n = table.length;
  const lo = new Float32Array(n * 4);
  const hi = new Float32Array(n * 4);
  const softLo = new Float32Array(n * 4);
  const softHi = new Float32Array(n * 4);
  const forestMin = new Float32Array(n);
  const forestSoft = new Float32Array(n);
  const prefer = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = table[i]!.rule;
    const soft = r.soft ?? {};
    /* the ramp width comes from the SAME resolver the CPU rule engine uses
     * (splat.ts `bandSoftness`, which applies `borderSoftScale`), so a border cannot
     * be wide on the CPU and tight on the GPU - that would site ground cover on a
     * material the shader never paints here. */
    const softness = bandSoftness(table[i]!, cfg);
    lo[i * 4 + Band.Slope] = r.slopeDeg[0];
    lo[i * 4 + Band.Height] = Number.isFinite(r.heightM[0])
      ? r.heightM[0]
      : -OPEN_CEILING;
    lo[i * 4 + Band.Moisture] = r.moisture[0];
    lo[i * 4 + Band.Curvature] = r.curvature[0];
    hi[i * 4 + Band.Slope] = r.slopeDeg[1];
    hi[i * 4 + Band.Height] = Number.isFinite(r.heightM[1]) ? r.heightM[1] : OPEN_CEILING;
    hi[i * 4 + Band.Moisture] = r.moisture[1];
    hi[i * 4 + Band.Curvature] = r.curvature[1];
    // These eight tests are the policy; the GLSL only ever sees the result. They
    // read the same domain edges as materialScore() in splat.ts on purpose: the
    // day one side learns a new edge, the other scores a different world.
    softLo[i * 4 + Band.Slope] = r.slopeDeg[0] <= SLOPE_MIN ? 0 : softness.slopeDeg;
    softLo[i * 4 + Band.Height] = r.heightM[0] <= HEIGHT_FLOOR_M ? 0 : softness.heightM;
    softLo[i * 4 + Band.Moisture] = r.moisture[0] <= MOISTURE_MIN ? 0 : softness.moisture;
    softLo[i * 4 + Band.Curvature] =
      r.curvature[0] <= CURVATURE_MIN ? 0 : softness.curvature;
    softHi[i * 4 + Band.Slope] = r.slopeDeg[1] >= SLOPE_MAX ? 0 : softness.slopeDeg;
    softHi[i * 4 + Band.Height] = Number.isFinite(r.heightM[1]) ? softness.heightM : 0;
    softHi[i * 4 + Band.Moisture] = r.moisture[1] >= MOISTURE_MAX ? 0 : softness.moisture;
    softHi[i * 4 + Band.Curvature] =
      r.curvature[1] >= CURVATURE_MAX ? 0 : softness.curvature;
    forestMin[i] = r.forestMin;
    forestSoft[i] = r.forestMin <= 0 ? 0 : (soft.forestMin ?? cfg.forestSoft);
    /* The SAME multiplier the CPU engine applies (splat.ts `materialScore`), from the
     * one place that decides it (realRows.ts). A `realOnly` row (R3 CP3.1) arrives as 0
     * outside realism mode, so `splatScore` yields 0 and the rule loop's `s > 0.0` test
     * drops it: the live program scores the eight rows it always scored. */
    prefer[i] = rowPrefer(table[i]!, cfg);
  }
  return {
    lo,
    hi,
    softLo,
    softHi,
    forestMin,
    forestSoft,
    prefer,
    floor: cfg.weightFloor,
    layers: n,
  };
}

/** Band membership from encoded bounds - the transcription of `splatBand`. */
export function bandFromTable(v: number, lo: number, softLo: number, hi: number, softHi: number): number {
  const low = softLo <= 0 ? (v >= lo ? 1 : 0) : smoothstep(lo - softLo, lo + softLo, v);
  const high = softHi <= 0 ? 1 : 1 - smoothstep(hi - softHi, hi + softHi, v);
  return low * high;
}

/** The transcription of `splatScore`: the same arithmetic as the GLSL, reading
 * only the encoded buffers (no config, no Infinity, no domain constants). */
export function scoreFromTable(q: SplatQuery, t: SplatTableGpu, i: number): number {
  const o = i * 4;
  const slope = bandFromTable(q.slopeDeg, t.lo[o]!, t.softLo[o]!, t.hi[o]!, t.softHi[o]!);
  const height = bandFromTable(
    q.heightM,
    t.lo[o + Band.Height]!,
    t.softLo[o + Band.Height]!,
    t.hi[o + Band.Height]!,
    t.softHi[o + Band.Height]!,
  );
  const moisture = bandFromTable(
    q.moisture,
    t.lo[o + Band.Moisture]!,
    t.softLo[o + Band.Moisture]!,
    t.hi[o + Band.Moisture]!,
    t.softHi[o + Band.Moisture]!,
  );
  const curvature = bandFromTable(
    q.curvature,
    t.lo[o + Band.Curvature]!,
    t.softLo[o + Band.Curvature]!,
    t.hi[o + Band.Curvature]!,
    t.softHi[o + Band.Curvature]!,
  );
  const forest =
    t.forestMin[i]! <= 0
      ? 1
      : smoothstep(
          t.forestMin[i]! - t.forestSoft[i]!,
          t.forestMin[i]! + t.forestSoft[i]!,
          q.forest,
        );
  return slope * height * moisture * curvature * forest * t.prefer[i]!;
}

/** The transcription of `splatTop`: `max` passes over the table, the same floor
 * and the same tie-break. Reference path (tests, a worker bake that wants the GPU
 * answer exactly); production uses splatInto(), which the parity test pins to it. */
export function topFromTable(
  q: SplatQuery,
  t: SplatTableGpu,
  layers: Int32Array,
  weights: Float32Array,
  max: number,
): number {
  const scores: number[] = [];
  let winner = 0;
  for (let i = 0; i < t.layers; i++) {
    const s = scoreFromTable(q, t, i);
    scores.push(s);
    if (s > winner) winner = s;
  }
  if (winner <= 0) return finishTop(layers, weights, 0, 0);
  const floor = winner * t.floor;
  const taken = new Uint8Array(t.layers);
  let n = 0;
  let sum = 0;
  for (let pass = 0; pass < max; pass++) {
    let bi = -1;
    let bs = 0;
    for (let i = 0; i < t.layers; i++) {
      const s = scores[i]!;
      if (!taken[i] && s >= floor && s > bs) {
        bs = s;
        bi = i;
      }
    }
    if (bi < 0) break;
    taken[bi] = 1;
    layers[n] = bi;
    weights[n] = bs;
    sum += bs;
    n++;
  }
  // (The runner-up lift was removed with splatInto's - see the splatWeights note.)
  return finishTop(layers, weights, n, sum);
}

/** Per-layer LOOK parameters the shader samples with (tile scales, tint,
 * height-blend contrast). Deliberately separate from `SplatTableGpu`: the rule
 * encoding above is mirrored line-for-line by `shaders/lib/splat.glsl` and pinned
 * by splatTable.test.ts, while this is plain data with no arithmetic to mirror -
 * a wrong value here changes the picture, never which material wins.
 * Units: metres of world space per texture tile (near = the detail pass, far = the
 * macro pass the shader cross-fades to with distance), linear albedo multiplier,
 * unitless height-blend contrast. */
export interface MaterialLookGpu {
  /** 2 floats per layer: near tile metres, far tile metres */
  readonly tile: Float32Array;
  /** 3 floats per layer: linear tint */
  readonly tint: Float32Array;
  /** 1 float per layer: height-blend contrast */
  readonly heightBlend: Float32Array;
  /** GROUND-V2 B3: 1 float per layer: 5 m hummock amplitude, metres */
  readonly dispAmp: Float32Array;
  readonly layers: number;
}

export function encodeMaterialLook(
  table: readonly MaterialDef[] = MATERIALS_V1,
): MaterialLookGpu {
  const n = table.length;
  const tile = new Float32Array(n * 2);
  const tint = new Float32Array(n * 3);
  const heightBlend = new Float32Array(n);
  const dispAmp = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const m = table[i]!;
    tile[i * 2] = m.tileM;
    tile[i * 2 + 1] = m.tileM * m.farScale;
    tint[i * 3] = m.tint[0];
    tint[i * 3 + 1] = m.tint[1];
    tint[i * 3 + 2] = m.tint[2];
    heightBlend[i] = m.heightBlend;
    dispAmp[i] = m.dispAmpM;
  }
  return { tile, tint, heightBlend, dispAmp, layers: n };
}
