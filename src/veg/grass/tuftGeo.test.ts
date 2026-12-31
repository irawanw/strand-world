import { describe, expect, it } from 'vitest';
import { patchGeometry, tuftGeometry } from './tuftGeo';

const tris = (g: { index: { count: number } | null }): number => (g.index ? g.index.count / 3 : 0);

describe('tuftGeo (PT.11 S1)', () => {
  it('a balanced TreeGen tuft costs 15-40 tris and stands at the origin', () => {
    const g = tuftGeometry('meadow', 11, 0.5);
    expect(tris(g)).toBeGreaterThanOrEqual(15);
    expect(tris(g)).toBeLessThanOrEqual(40);
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeLessThanOrEqual(0.5 * 1.3);
    expect(Object.keys(g.attributes).sort()).toEqual(['color', 'normal', 'position', 'uv']);
  });
  it('is deterministic per seed', () => {
    const a = tuftGeometry('pasture', 5, 0.4).getAttribute('position').array;
    const b = tuftGeometry('pasture', 5, 0.4).getAttribute('position').array;
    expect(Array.from(a)).toEqual(Array.from(b));
  });
  it('a 3 m patch at 6 tufts/m^2 stays under 2000 tris and inside its square', () => {
    const g = patchGeometry('meadow', 3, 3, 0.45, 6);
    expect(tris(g)).toBeLessThan(2000);
    expect(tris(g)).toBeGreaterThan(500);
    const bb = g.boundingBox!;
    expect(bb.min.x).toBeGreaterThan(-1.9); expect(bb.max.x).toBeLessThan(1.9);
    const uv = g.getAttribute('uv');
    expect(uv.getX(0)).toBe(0.5); expect(uv.getY(uv.count - 1)).toBe(0.5);
  });
});
