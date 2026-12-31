/* OAK1-L7b: the near leaf's baked albedo detail. What the planner asked for is a leaf that
 * reads as a LEAF - a pale midrib, side veins, a lighter margin - so the test pins exactly
 * those features exist in the bytes, that they are where the GEOMETRY'S uv puts them (the
 * leafTemplate writes u across the blade, v along it), and that the bake is reproducible.
 * The alternative - noise in the shader - is the thing the repo forbids, so nothing here may
 * depend on a clock or a counter. */
import { describe, expect, it } from 'vitest';
import { oakLeafTexPixels, type OakLeafTex } from './oakLeafTexture';

const T: OakLeafTex = { size: 64, veins: 5, midrib: 0.028, margin: 0.1, veinGain: 0.26, blotch: 0.16 };

const px = (b: Uint8Array, n: number, u: number, v: number): number => {
  const i = Math.round(u * (n - 1)), j = Math.round(v * (n - 1));
  return b[(j * n + i) * 4]!;
};

describe('the baked oak leaf detail (OAK1-L7b)', () => {
  it('bakes a pale midrib, a lighter margin, and the vein count the row asks for', () => {
    const n = T.size;
    const b = oakLeafTexPixels(T);
    const blade = px(b, n, 0.28, 0.55); // the blade between two veins, inside the margin
    expect(px(b, n, 0.5, 0.55)).toBeGreaterThan(blade + 20); // the spine is paler
    expect(px(b, n, 0.97, 0.55)).toBeGreaterThan(blade + 10); // and so is the edge
    // Count the veins along one scan line: the local maxima between the rib and one margin.
    const row = 0.6;
    let ridges = 0;
    for (let i = Math.round(0.55 * (n - 1)); i < Math.round(0.88 * (n - 1)); i++) {
      const a = px(b, n, (i - 1) / (n - 1), row), c = px(b, n, i / (n - 1), row), d = px(b, n, (i + 1) / (n - 1), row);
      if (c > a && c >= d && c > blade + 8) ridges++;
    }
    expect(ridges).toBeGreaterThanOrEqual(1); // one vein crosses that height, at least
    expect(ridges).toBeLessThan(6); // and it is not confetti
  });

  it('is deterministic and stays near the leaf colour it multiplies', () => {
    const a = oakLeafTexPixels(T), b = oakLeafTexPixels({ ...T });
    expect(Array.from(a)).toEqual(Array.from(b));
    let sum = 0;
    for (let i = 0; i < a.length; i += 4) sum += a[i]!;
    const mean = sum / (a.length / 4);
    // The blade sits a little under the row's colour so the pale features have headroom, so
    // the mean is a shade under 1 - a mean far below that would quietly recolour the leaves
    // instead of detailing them.
    expect(mean).toBeGreaterThan(165);
    expect(mean).toBeLessThan(256);
  });
});
