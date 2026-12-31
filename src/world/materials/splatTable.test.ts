/**
 * splatTable.test.ts - the GPU contract. shaders/lib/splat.glsl holds the
 * arithmetic and none of the policy, so this file pins both halves of that deal:
 * the encoder must never hand the shader an Infinity and must encode each row's
 * open sides and per-row softness the way the rule engine reads them, and the TS
 * mirror of the GLSL must reproduce the rule engine's scores and blend for every
 * place in the domain. A failure here means the shader would shade a different
 * world than the worker baked. */

import { describe, expect, it } from 'vitest';
import { MATERIALS_V1, MAT_LAYER } from '../../config/materials';
import { SPLAT_V1 } from '../../config/splat';
import { rand } from '../../core/rng';
import { materialScore, splatInto, splatWeights, type SplatQuery } from './splat';
import { rowPrefer } from './realRows';
import { Band, encodeSplatTable, scoreFromTable, topFromTable } from './splatTable';

const t = encodeSplatTable();
const OPEN_CEILING = 1e9;

function place(i: number): SplatQuery {
  return {
    slopeDeg: rand(3, i, 1) * 90,
    heightM: -30 + rand(3, i, 2) * 1700,
    curvature: rand(3, i, 3) * 2 - 1,
    moisture: rand(3, i, 4),
    forest: rand(3, i, 5),
  };
}

describe('splat table encoding', () => {
  it('leaves no Infinity in a buffer the shader has to hold', () => {
    for (const buf of [
      t.lo,
      t.hi,
      t.softLo,
      t.softHi,
      t.forestMin,
      t.forestSoft,
      t.prefer,
    ]) {
      for (const v of buf) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Math.abs(v)).toBeLessThanOrEqual(OPEN_CEILING);
      }
    }
    // The rows that DO have an open ceiling arrive as the sentinel plus no ramp.
    expect(t.hi[MAT_LAYER.rock * 4 + Band.Height]).toBe(OPEN_CEILING);
    expect(t.softHi[MAT_LAYER.rock * 4 + Band.Height]).toBe(0);
    expect(t.hi[MAT_LAYER.snow * 4 + Band.Height]).toBe(OPEN_CEILING);
    expect(t.lo[MAT_LAYER.sand * 4 + Band.Height]).toBeGreaterThan(-OPEN_CEILING); // sand has a floor
  });

  it('encodes a bound at the domain edge as an open side', () => {
    // grass and dirt slope bands start at 0, cliff rock ends at 90: no ramp
    // outside the domain, and no ramp below sea level either.
    expect(t.softLo[MAT_LAYER.grass_ground * 4 + Band.Slope]).toBe(0);
    expect(t.softLo[MAT_LAYER.dirt * 4 + Band.Slope]).toBe(0);
    expect(t.softHi[MAT_LAYER.cliff_rock * 4 + Band.Slope]).toBe(0);
    // gravel's slope band starts at 30 deg, so that side does ramp.
    expect(t.softLo[MAT_LAYER.gravel * 4 + Band.Slope]).toBeCloseTo(
      SPLAT_V1.slopeSoftDeg * SPLAT_V1.borderSoftScale,
      6,
    );
    // curvature -1 and +1 are the ends of the field's range: grass and gravel span it,
    // so neither side ramps (PM3b opened both rows, because a 0.4 ceiling plus the wide
    // global ramp left convex hollows with no material at all).
    expect(t.softLo[MAT_LAYER.grass_ground * 4 + Band.Curvature]).toBe(0);
    expect(t.softHi[MAT_LAYER.gravel * 4 + Band.Curvature]).toBe(0);
    expect(t.softLo[MAT_LAYER.gravel * 4 + Band.Curvature]).toBe(0);
    // Rock keeps its OWN tight curvature ramp: the rock/scree boundary is the one place
    // where the global 0.85 would cost it the tie on flat-as-seen-by-curvature slopes.
    expect(t.softHi[MAT_LAYER.rock * 4 + Band.Curvature]).toBeCloseTo(0.2, 6);
    // moisture 0..1 likewise.
    expect(t.softLo[MAT_LAYER.dirt * 4 + Band.Moisture]).toBe(0);
    expect(t.softHi[MAT_LAYER.grass_ground * 4 + Band.Moisture]).toBe(0);
    // forest_floor's moisture band starts at 0.4, so it ramps - by the ROW's own
    // softness, which is tighter than the global one ( at the global 0.32 width the
    // litter floor lost every tie to grass and never drew under a canopy).
    expect(t.softLo[MAT_LAYER.forest_floor * 4 + Band.Moisture]).toBeCloseTo(
      MATERIALS_V1[MAT_LAYER.forest_floor]!.rule.soft?.moisture ?? SPLAT_V1.moistureSoft,
      6,
    );
    // Every band's height floor is sea level or the sea floor, so nothing ramps
    // downward: the coastal shelf must not be scored at half strength (see
    // HEIGHT_FLOOR_M in splat.ts). Snow starts at 1200 m, so it does ramp.
    for (const def of MATERIALS_V1) {
      const i = MAT_LAYER[def.id] * 4 + Band.Height;
      if (def.rule.heightM[0] <= 0) expect(t.softLo[i], def.id).toBe(0);
      else
        expect(t.softLo[i], def.id).toBeCloseTo(
          (def.rule.soft?.heightM ?? SPLAT_V1.heightSoftM) *
            (def.rule.soft?.heightM === undefined ? SPLAT_V1.borderSoftScale : 1),
          6,
        );
    }
    expect(t.softLo[MAT_LAYER.snow * 4 + Band.Height]).toBeCloseTo(
      SPLAT_V1.heightSoftM * SPLAT_V1.borderSoftScale,
      6,
    );
  });

  it('carries the per-row softness override through', () => {
    // The beach row overrides the global height ramp with its own (an 8 m shore ramp:
    // wide enough that the shoreline cannot pop per metre of ground, tight enough that
    // sand is gone long before the global 150 m would have let it climb inland).
    expect(t.softHi[MAT_LAYER.sand * 4 + Band.Height]).toBeCloseTo(
      MATERIALS_V1[MAT_LAYER.sand]!.rule.soft?.heightM ?? 0,
      6,
    );
    expect(t.softHi[MAT_LAYER.sand * 4 + Band.Height]).toBeLessThan(SPLAT_V1.heightSoftM);
    expect(t.softHi[MAT_LAYER.grass_ground * 4 + Band.Height]).toBeCloseTo(
      SPLAT_V1.heightSoftM * SPLAT_V1.borderSoftScale,
      6,
    );
    // widened every GLOBAL ramp by borderSoftScale and
    // left the per-row overrides alone, because an override is a measured policy width.
    // Grass opts out on slope - it is the cliff cut, not a texture border - so its fade
    // still ends at 50 deg while the rock row's (no override) did widen.
    expect(t.softHi[MAT_LAYER.grass_ground * 4 + Band.Slope]).toBeCloseTo(
      MATERIALS_V1[MAT_LAYER.grass_ground]!.rule.soft?.slopeDeg ?? 0,
      6,
    );
    expect(t.softLo[MAT_LAYER.rock * 4 + Band.Slope]).toBeCloseTo(
      SPLAT_V1.slopeSoftDeg * SPLAT_V1.borderSoftScale,
      6,
    );
  });

  it('gives a forestMin 0 row no forest ramp at all', () => {
    expect(t.forestMin[MAT_LAYER.grass_ground]).toBe(0);
    expect(t.forestSoft[MAT_LAYER.grass_ground]).toBe(0);
    expect(t.forestMin[MAT_LAYER.forest_floor]).toBe(0.5);
    expect(t.forestSoft[MAT_LAYER.forest_floor]).toBeCloseTo(SPLAT_V1.forestSoft, 6); // f32
  });

  it('ships the preference multipliers the rule engine applies', () => {
    // Both sides read the ONE number realRows.ts hands out, so a row the running mode
    // excludes is 0 in the table exactly as it is 0 in the CPU engine: on the GPU the
    // rule loop's `s > 0.0` test then never picks it, which is the REAL-only rows'
    // byte-identity for the live shader.
    for (let i = 0; i < MATERIALS_V1.length; i++) {
      const def = MATERIALS_V1[i]!;
      expect(t.prefer[i], def.id).toBeCloseTo(rowPrefer(def, SPLAT_V1), 6);
      if (def.rule.realOnly) expect(t.prefer[i], def.id).toBe(0);
      else expect(t.prefer[i], def.id).toBeCloseTo(SPLAT_V1.preference[def.id] ?? 1, 6);
    }
  });
});

describe('splat GPU mirror', () => {
  it('scores every layer exactly as the rule engine does', () => {
    for (let i = 0; i < 20_000; i++) {
      const q = place(i);
      for (let l = 0; l < MATERIALS_V1.length; l++) {
        // The buffers are Float32, so a bound like moisture 0.32 arrives rounded:
        // agreement to 1e-5 is what "the same rule" means across a float32 hop.
        expect(scoreFromTable(q, t, l)).toBeCloseTo(
          materialScore(q, MATERIALS_V1[l]!, SPLAT_V1),
          5,
        );
      }
    }
  });

  it('picks the same blend as splatInto', () => {
    const a = new Int32Array(SPLAT_V1.topK);
    const aw = new Float32Array(SPLAT_V1.topK);
    const b = new Int32Array(SPLAT_V1.topK);
    const bw = new Float32Array(SPLAT_V1.topK);
    for (let i = 0; i < 20_000; i++) {
      const q = place(i);
      const n = topFromTable(q, t, a, aw, SPLAT_V1.topK);
      const m = splatInto(q, b, bw, SPLAT_V1.topK);
      expect(n).toBe(m);
      for (let k = 0; k < n; k++) {
        expect(a[k]).toBe(b[k]);
        expect(aw[k]!).toBeCloseTo(bw[k]!, 5); // f32 weights vs the f64 engine
      }
      expect(aw.reduce((s, v, k) => s + (k < n ? v : 0), 0)).toBeCloseTo(1, 5);
    }
  });

  it('falls back the same way as the rule engine when nothing fits', () => {
    // A table that cannot answer: snow on a beach. Both halves must hand the
    // shader exactly one layer at weight 1 (layer 0 of the table they were given).
    const only = [MATERIALS_V1[MAT_LAYER.snow]!];
    const t2 = encodeSplatTable(SPLAT_V1, only);
    const q: SplatQuery = {
      slopeDeg: 3,
      heightM: 2,
      curvature: 0,
      moisture: 0.5,
      forest: 0,
    };
    const layers = new Int32Array(SPLAT_V1.topK);
    const weights = new Float32Array(SPLAT_V1.topK);
    expect(topFromTable(q, t2, layers, weights, SPLAT_V1.topK)).toBe(1);
    expect(layers[0]).toBe(0);
    expect(weights[0]).toBe(1);
    expect(splatWeights(q, SPLAT_V1, only)).toEqual([{ layer: 0, weight: 1 }]);
  });
});
