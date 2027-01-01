/* farmPlots.test.ts - the vegetables of a square: repeatable, inside it, on fields only, never on top of each other. */
import { describe, expect, it } from 'vitest';
import { CROP, farmSites, type Crop } from './farmPlots';

const flat = (share: number) => ({ heightAt: () => 5, fieldsAt: () => share });
const at = (crop: Crop, share = 1, x0 = -100) =>
  farmSites(flat(share), { crop, extent: [x0, 40, x0 + 100, 140], stepM: 0.6 });

describe('farmSites', () => {
  it('fills fields with each crop, the same way twice', () => {
    const all = (Object.keys(CROP) as Crop[]).map((c) => at(c));
    expect(all.reduce((n, r) => n + r.length / 6, 0)).toBeGreaterThan(1500);
    expect(at('cabbage')).toEqual(all[0]);
  });
  it('keeps to its square and leaves unploughed land alone', () => {
    const r = at('potato');
    for (let i = 0; i < r.length; i += 6) {
      expect(r[i]! >= -100 && r[i]! < 0 && r[i + 2]! >= 40 && r[i + 2]! < 140).toBe(true);
    }
    expect(at('potato', 0).length).toBe(0);
  });
  it('gives every plant room', () => {
    const r = at('cabbage'), pts = Array.from({ length: Math.min(700, r.length / 6) }, (_, i) => [r[i * 6]!, r[i * 6 + 2]!] as const);
    let least = Infinity;
    pts.forEach((a, i) => { for (let j = 0; j < i; j++) least = Math.min(least, Math.hypot(a[0] - pts[j]![0], a[1] - pts[j]![1])); });
    expect(least).toBeGreaterThan(0.25);
  });
});
