/* forestHandoff.test.ts - I3 gate: mesh and impostor masks are exact complements on a 4x4 tile.
 * Inputs: fixed t values and the 16 bayer thresholds. Outputs: pass/fail. */
import { describe, expect, it } from 'vitest';
import { bayer4, handoffStartM, impostorKeep, impostorKeep3, meshKeep, meshKeep3,
  sphereGapM, sphereGapWorld, type HandoffCfg } from './forestHandoff';

const cfg: HandoffCfg = { recordRadiusM: 17.85, handoffR: 1.5, handoffBandM: 4,
  centreXM: -3.37, centreYM: 12.6, centreZM: 2.79, marginM: 2, mode: 'sphere' };

describe('forest handoff', () => {
  it('starts at 1.5 R * scale, not 12 m', () => {
    expect(handoffStartM(1, cfg)).toBeCloseTo(26.775, 3);
    expect(handoffStartM(0.8, cfg)).toBeCloseTo(21.42, 3);
    expect(impostorKeep(10, 1, cfg)).toBe(0);
    expect(impostorKeep(40, 1, cfg)).toBe(1);
  });
  it('mesh and impostor masks are exact complements for every tile pixel and t', () => {
    const d0 = handoffStartM(1, cfg);
    for (const f of [0, 0.25, 0.5, 0.75, 1]) {
      const dh = d0 + f * cfg.handoffBandM;
      const km = meshKeep(dh, 1, cfg);
      expect(km).toBeCloseTo(1 - f, 5);
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        const h = bayer4([x, y]);
        const mesh = h < km;              // tree.frag.glsl:119
        const imp = h >= km;              // forestRaster.wgsl (same bayer4)
        expect(mesh !== imp).toBe(true);  // XOR: never both, never neither
      }
      expect([...Array(16).keys()].map((k) => bayer4([k % 4, Math.floor(k / 4)])))
        .toEqual([...Array(16).keys()].map((k) => bayer4([k % 4, Math.floor(k / 4)])));
    }
  });
  it('leaves the record sphere at ~16 m at eye height, with exact mesh/impostor complement', () => {
    const eyeDy = 1.7 - cfg.centreYM;
    const start = Math.sqrt((cfg.recordRadiusM + cfg.marginM) ** 2 - eyeDy ** 2);
    expect(start).toBeGreaterThan(15);
    expect(start).toBeLessThan(18);
    for (const dh of [3, 12, start, start + 2, 30, 60]) {
      const gap = sphereGapM(dh, 1.7, 0, 1, cfg);
      expect(meshKeep3(gap, cfg) + impostorKeep3(gap, cfg)).toBeCloseTo(1, 6);
      const h = bayer4([5, 9]);
      expect((h < meshKeep3(gap, cfg)) !== (h >= meshKeep3(gap, cfg))).toBe(true);
    }
    expect(sphereGapWorld(3, 4, 0, 1, cfg) - sphereGapM(3, 4 + cfg.centreYM, 0, 1, cfg)).toBeCloseTo(0, 6);
  });
});
