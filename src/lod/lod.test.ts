/* lod.test.ts - L1 pins: the pixel rule, the 2 s no-pop fade and hysteresis. */
import { describe, expect, it } from 'vitest';
import { OAK_PIXEL_RULE, detailBand, lodBands, metresPerPixelAt1M } from './pixelRule';
import { advanceLod, advanceLodTo, fadeDelay, initialLod, lodWeights, targetLevel } from './decider';

describe('OAK3-LOD L1 pixel rule', () => {
  it('puts the bands at the sizes in the design at 1080p / 60 deg', () => {
    const k = metresPerPixelAt1M(60, 1080);
    expect(k).toBeCloseTo(0.00107, 4);
    const [lobe, leaf, cluster] = lodBands(OAK_PIXEL_RULE, 60, 1080);
    expect(lobe!.endM).toBeCloseTo(0.01 / k, 1);       // ~9.3 m
    expect(leaf!.endM).toBeCloseTo(0.10 / k, 1);       // ~93 m
    expect(cluster!.endM).toBeCloseTo(0.40 / k, 1);    // ~373 m
    for (const b of [lobe!, leaf!, cluster!]) expect(b.startM).toBeLessThan(b.endM);
  });

  it('moves the bands out on a 4K screen and in when the fov narrows', () => {
    const a = detailBand(0.1, 60, 1080).endM;
    expect(detailBand(0.1, 60, 2160).endM).toBeCloseTo(a * 2, 5);
    expect(detailBand(0.1, 40, 1080).endM).toBeGreaterThan(a);
  });
});

describe('OAK3-LOD L1 slow fade', () => {
  const bands = lodBands(OAK_PIXEL_RULE, 60, 1080);

  it('takes >= 1.5 s to change level and draws BOTH levels throughout', () => {
    let s = initialLod(0);
    s = advanceLod(s, 15, 0.016, bands, 0.1, 2.0);
    expect(s.from).toBe(0);
    expect(s.to).toBe(1);
    expect(lodWeights(s).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(s.t).toBeLessThan(0.02); // first frame changes almost nothing: no pop
    for (let i = 0; i < 60; i++) s = advanceLod(s, 15, 0.016, bands, 0.1, 2.0);
    expect(s.t).toBeLessThan(1); // ~1 s in, still fading
    for (let i = 0; i < 70; i++) s = advanceLod(s, 15, 0.016, bands, 0.1, 2.0);
    expect(s.t).toBe(1);
    expect(s.settled).toBe(1);
  });

  it('a camera that stops mid-fade still finishes it', () => {
    let s = advanceLod(initialLod(0), 15, 1.0, bands, 0.1, 2.0);
    expect(s.t).toBeCloseTo(0.5, 2);
    for (let i = 0; i < 70; i++) s = advanceLod(s, 15, 0.016, bands, 0.1, 2.0);
    expect(s.t).toBe(1);
    expect(s.to).toBe(1);
  });

  it('hysteresis stops chatter on an edge', () => {
    const mid = (bands[0]!.startM + bands[0]!.endM) / 2;
    const s = initialLod(0);
    expect(targetLevel(mid, s, bands, 0.1)).toBe(0); // inside the overlap: keep the old level
    expect(targetLevel(bands[0]!.endM * 1.2, s, bands, 0.1)).toBe(1);
    const up = initialLod(1);
    expect(targetLevel(bands[0]!.startM * 0.8, up, bands, 0.1)).toBe(0);
  });

  it('weights never jump (no > 0.05 step in one frame at 60 fps)', () => {
    let s = initialLod(0), prev = lodWeights(s);
    for (let i = 0; i < 200; i++) {
      s = advanceLod(s, 15, 1 / 60, bands, 0.1, 2.0);
      const w = lodWeights(s);
      for (let k = 0; k < 4; k++) expect(Math.abs(w[k]! - prev[k]!)).toBeLessThan(0.05);
      prev = w;
    }
  });

  it('stagger is stable and in [0,1)', () => {
    expect(fadeDelay(7, 42)).toBe(fadeDelay(7, 42));
    expect(fadeDelay(7, 42)).not.toBe(fadeDelay(7, 43));
    for (let i = 0; i < 200; i++) {
      const v = fadeDelay(7, i);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('R10 retarget mid-fade stays continuous for 2000 random target steps', () => {
    const dt = 1 / 60, fadeS = 2, cap = 1.6 * dt / fadeS;
    let seed = 12345, s = initialLod(0), prev = lodWeights(s);
    for (let i = 0; i < 2000; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const target = seed % 4; // deterministic, includes reversals and third-level jumps
      s = advanceLodTo(s, target, dt, fadeS);
      const w = lodWeights(s);
      expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
      for (let k = 0; k < 4; k++) expect(Math.abs(w[k]! - prev[k]!)).toBeLessThanOrEqual(cap);
      prev = w;
    }
  });
  it('R10 a pending target that is withdrawn never starts a second fade', () => {
    const dt = 1 / 60, fadeS = 2;
    let s = advanceLodTo(initialLod(0), 1, dt, fadeS);      // fade 0 -> 1 starts
    for (let i = 0; i < 30; i++) s = advanceLodTo(s, 1, dt, fadeS);
    s = advanceLodTo(s, 2, dt, fadeS);                      // brief retarget to 2 (pending)
    for (let i = 0; i < 400; i++) s = advanceLodTo(s, 1, dt, fadeS); // camera returns: target 1
    expect(s).toEqual({ settled: 1, from: 1, to: 1, t: 1 });
  });
});
