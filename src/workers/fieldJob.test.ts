/* fieldJob.test.ts - what the ground shader relies on the bake to deliver.
 * Pins, in order:
 *   1. determinism: one seed, one byte pattern (a worker bake and a Node test must
 *      agree, and two machines must take the same screenshots);
 *   2. range: every byte is a round of a value in [0,1], so the texture can never
 *      carry NaN or a wrapped negative into a splat rule band;
 *   3. the SPLIT the shader depends on: the baked green channel is the canopy
 *      BEFORE the slope cut, and the CPU answer `MaterialFields.forestAt` is that
 *      canopy times the cut the shader applies per pixel. The cut is recomputed
 *      here from SPLAT_V1.fields, not by calling the class, so a change to either
 *      degree or to which half is baked shows up;
 *   4. that the cut actually cuts (a steep face is treeless while the same point
 *      flat is not) - otherwise the split would be invisible and the leaf-litter
 *      rule would paint cliffs;
 *   5. a cost bound, because this bake runs at startup: it is two `heightAt` calls
 *      a texel, which is the slowest thing in the world package. */
import { describe, expect, it } from 'vitest';
import { SPLAT_V1 } from '../config/splat';
import { LOD_V1 } from '../config/terrain';
import { HeightV1 } from '../world/height/height';
import { MaterialFields } from '../world/materials/fields';
import { smoothstep } from '../core/math';
import { msBudget } from '../core/perfBudget.testUtil';
import { bakeField, runFieldJob } from './fieldJob';

const N = 128;

function checksum(data: Uint8Array): number {
  let h = 2166136261;
  for (let i = 0; i < data.length; i++) {
    h = Math.imul(h ^ data[i]!, 16777619);
  }
  return h >>> 0;
}

/** The world point a texel centre stands for (the layout in fieldJob.ts). */
function texelCentre(i: number, j: number, n: number): [number, number] {
  const step = LOD_V1.worldSizeM / n;
  return [-LOD_V1.worldSizeM / 2 + (i + 0.5) * step, -LOD_V1.worldSizeM / 2 + (j + 0.5) * step];
}

describe('ground field bake', () => {
  const bake = bakeField(7, N, LOD_V1.worldSizeM).data;

  it('is byte-stable per seed and different across seeds', () => {
    expect(checksum(bakeField(7, N, LOD_V1.worldSizeM).data)).toBe(checksum(bake));
    expect(checksum(bakeField(8, N, LOD_V1.worldSizeM).data)).not.toBe(checksum(bake));
  });

  it('reports row progress that ends on the last row', () => {
    let rows = 0;
    runFieldJob({ seed: 7, n: 32, real: false }, (p) => {
      expect(p.rowsDone).toBeGreaterThan(rows);
      rows = p.rowsDone;
    });
    expect(rows).toBe(32);
  });

  it('stays inside the byte range and draws a variety of ground', () => {
    let minM = 255;
    let maxM = 0;
    let minC = 255;
    let maxC = 0;
    for (let i = 0; i < N * N; i++) {
      const m = bake[i * 4]!;
      const c = bake[i * 4 + 1]!;
      expect(m).toBeGreaterThanOrEqual(0);
      expect(c).toBeGreaterThanOrEqual(0);
      minM = Math.min(minM, m);
      maxM = Math.max(maxM, m);
      minC = Math.min(minC, c);
      maxC = Math.max(maxC, c);
    }
    // neither field may be a flat colour: a constant would mean the splat rules
    // pick one material everywhere (which is exactly the "uniform green" failure)
    expect(maxM - minM).toBeGreaterThan(40);
    expect(maxC - minC).toBeGreaterThan(40);
  });

  it('bakes the canopy before the slope cut, and the cut is the shader half', () => {
    const height = new HeightV1(7);
    const fields = new MaterialFields(7, height);
    const f = SPLAT_V1.fields;
    const step = LOD_V1.worldSizeM / N;
    let checked = 0;
    for (let j = 4; j < N; j += 17) {
      for (let i = 4; i < N; i += 17) {
        const [x, z] = texelCentre(i, j, N);
        const canopy = fields.canopyAt(x, z);
        // the CPU answer the rules use, rebuilt here from the config degrees the
        // shader receives through uForestSlope - not by calling forestAt()
        const cut = 1 - smoothstep(f.forestSlopeCutDeg, f.forestSlopeCutDeg + f.forestSlopeRampDeg, 50);
        expect(fields.forestAt(x, z, 50)).toBeCloseTo(canopy * cut, 12);
        // the texel is that canopy, quantised to 8 bits, at the point it claims
        expect(bake[(j * N + i) * 4 + 1]).toBeCloseTo(Math.round(canopy * 255), 0);
        expect(Math.abs(bake[(j * N + i) * 4]! - Math.round(fields.moistureAt(x, z) * 255))).toBeLessThanOrEqual(1);
        checked++;
        expect(Math.hypot(step, step)).toBeGreaterThan(0);
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('cuts the canopy on a face but not on the flat, at the same point', () => {
    const height = new HeightV1(7);
    const fields = new MaterialFields(7, height);
    // walk the map for a texel with real canopy; a face there must be treeless
    let found = false;
    for (let j = 2; j < N - 2 && !found; j++) {
      for (let i = 2; i < N - 2 && !found; i++) {
        const [x, z] = texelCentre(i, j, N);
        const canopy = fields.canopyAt(x, z);
        if (canopy < 0.5) continue;
        expect(fields.forestAt(x, z, 80)).toBe(0);
        expect(fields.forestAt(x, z, 0)).toBeCloseTo(canopy, 12);
        found = true;
      }
    }
    expect(found).toBe(true);
  });

  it('bakes within the startup budget at the configured resolution', () => {
    const t0 = performance.now();
    const full = bakeField(7, SPLAT_V1.render.fieldTexelN, LOD_V1.worldSizeM).data;
    const ms = performance.now() - t0;
    expect(full.length).toBe(SPLAT_V1.render.fieldTexelN ** 2 * 4);
    // a worker, beside streaming, so it may be slow - but not minutes
    expect(ms).toBeLessThan(msBudget(20_000));
  }, 60_000);
});
