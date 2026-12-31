import { describe, expect, it } from 'vitest';
import { HORIZON_RULE_V1, hzEdgeM, hzKeepCfg } from './horizonRule';

const cfg = { crumbCutoffM: 40, crumbAcrossM: 0.6, drawM: 200 };

describe('horizon rule POC config', () => {
  it('a crumb leaves at the crumb distance plus its band, a rock at the draw edge', () => {
    expect(hzEdgeM(0.3, cfg)).toBe(40 + HORIZON_RULE_V1.crumbBandM);
    expect(hzEdgeM(1.2, cfg)).toBe(200);
    expect(hzEdgeM(0.3, { ...cfg, crumbCutoffM: 0 })).toBe(200);
  });
  it('the keep table only widens the crumb ring when armed', () => {
    expect(hzKeepCfg(false, cfg)).toBe(cfg);
    expect(hzKeepCfg(true, cfg).crumbCutoffM).toBe(40 + HORIZON_RULE_V1.crumbBandM);
  });
});

describe('hzLeaveCpu (mirror of lib/horizonRule.glsl)', () => {
  it('is 0 inside the band, 1 at the edge, and never goes back as d grows', async () => {
    const { hzLeaveCpu } = await import('./horizonRule');
    expect(hzLeaveCpu(12.3, -45.6, 100, 200, 30)).toEqual([0, 0]);
    expect(hzLeaveCpu(12.3, -45.6, 200, 200, 30)[0]).toBe(1);
    let prev = 0;
    for (let d = 160; d <= 200; d += 0.5) {
      const [s] = hzLeaveCpu(12.3, -45.6, d, 200, 30);
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
  });
});
