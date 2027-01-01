import { describe, expect, it } from 'vitest';
import type { PtWireMaps } from './ptBuild';
import { gradedMaps } from './ptFieldTrees';

describe('tree colours', () => {
  it('leave the grown maps alone: the cache saves them after the trees are coloured', () => {
    const map = (): { data: Uint8Array; w: number; h: number } => ({ data: new Uint8Array([100, 100, 100, 255]), w: 1, h: 1 });
    const part = (): object => ({ albedo: map(), normal: map(), orm: map() });
    const maps = { leaf: part(), bark: part() } as unknown as PtWireMaps;
    const once = gradedMaps(maps, { leaf: [2, 1, 0.5] }), again = gradedMaps(maps, { leaf: [2, 1, 0.5] });
    expect([...maps.leaf.albedo.data]).toEqual([100, 100, 100, 255]);
    expect(once.leaf.albedo.data[0]!).toBeGreaterThan(130);
    expect(once.leaf.albedo.data[2]!).toBeLessThan(80);
    expect([...again.leaf.albedo.data]).toEqual([...once.leaf.albedo.data]);
    expect(once.bark).toBe(maps.bark);
  });
});
