/* gpuGovernor.test.ts - the one-budget rule: shrink over budget, recover slowly,
 *   ignore single-frame spikes, stay bounded. */
import { describe, it, expect } from 'vitest';
import { GpuGovernor, GPU_GOVERNOR_V1, type GovernorCfg } from './gpuGovernor';

function cfg(): GovernorCfg { return { ...GPU_GOVERNOR_V1 }; }

describe('GpuGovernor', () => {
  it('starts at 1 and ignores short windows and spikes', () => {
    const g = new GpuGovernor(cfg());
    expect(g.update(34)).toBe(1);
    for (let i = 0; i < 4; i++) g.update(34);
    expect(g.value).toBe(1); // fewer than 6 samples: no action
    for (let i = 0; i < 30; i++) g.update(34);
    expect(g.value).toBeLessThan(1);
    const before = g.value;
    g.update(4); // one cheap frame in a window of 30 slow ones
    expect(g.value).toBeLessThan(before); // median still slow, shrink continues
  });

  it('shrinks when the rolling median is over the cap', () => {
    const g = new GpuGovernor(cfg());
    for (let i = 0; i < 30; i++) g.update(34);
    expect(g.value).toBeLessThan(1);
    const first = g.value;
    for (let i = 0; i < 30; i++) g.update(34);
    expect(g.value).toBeLessThan(first);
  });

  it('stays inside the dead band when the frame is near the budget', () => {
    const g = new GpuGovernor(cfg());
    for (let i = 0; i < 60; i++) g.update(21); // 0.84 of 25, between low and high
    expect(g.value).toBe(1);
  });

  it('recovers slowly once there is headroom', () => {
    const g = new GpuGovernor(cfg());
    for (let i = 0; i < 60; i++) g.update(34);
    const low = g.value;
    for (let i = 0; i < 45; i++) g.update(15);
    expect(g.value).toBeGreaterThan(low);
    expect(g.value).toBeLessThanOrEqual(1);
  });

  it('never drops below the configured floor and survives NaN', () => {
    const g = new GpuGovernor(cfg());
    for (let i = 0; i < 600; i++) g.update(80);
    expect(g.value).toBeGreaterThanOrEqual(GPU_GOVERNOR_V1.min);
    expect(g.update(Number.NaN)).toBe(g.value);
    g.reset();
    expect(g.value).toBe(1);
  });
});
