/* shellTipField.test.ts - the ground-shell tip field: determinism, ranges, wrap.
 * The bake feeds groundShell.glsl's POM march; a non-wrapping tile or a zero
 * gap floor shows up on screen as a seam grid or a march that never hits.
 * Run: npx vitest run src/render/tsl/shellTipField.test.ts */
import { describe, expect, it } from 'vitest';
import { bakeShellField } from './shellTipField';

const N = 128;

function channel(data: Uint8Array, ch: 0 | 1): Uint8Array {
  const out = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) out[i] = data[i * 2 + ch] ?? 0;
  return out;
}

describe('shell tip field', () => {
  it('bakes the same bytes every call (determinism: golden honesty)', () => {
    for (const far of [false, true]) {
      expect(bakeShellField(far)).toEqual(bakeShellField(far));
    }
  });

  it('keeps the gap floor and the 0..1 range in both modes', () => {
    for (const far of [false, true]) {
      const h = channel(bakeShellField(far), 0);
      expect(Math.min(...h)).toBeGreaterThanOrEqual(10); // 0.04 gap floor
      expect(Math.max(...h)).toBeLessThanOrEqual(255);
    }
  });

  it('stroke mode paints real coverage with real gaps left', () => {
    const h = channel(bakeShellField(true), 0);
    const painted = h.filter((v) => v > 12).length / (N * N);
    expect(painted).toBeGreaterThan(0.05); // strokes are there
    expect(painted).toBeLessThan(0.9); // and the march still finds gaps
  });

  it('stroke mode wraps: the first column continues from the last', () => {
    const h = channel(bakeShellField(true), 0);
    // A stroke crossing x=0 must have bled from roots near x=N-1: the
    // coverage of column 0 must look like an interior column, not a cliff.
    const col = (x: number) => {
      let sum = 0;
      for (let y = 0; y < N; y++) sum += h[y * N + x] ?? 0;
      return sum / N;
    };
    const edges = Math.abs(col(0) - col(N - 1));
    const interior = Math.abs(col(40) - col(41));
    expect(edges).toBeLessThan(4 * Math.max(interior, 2)); // no seam cliff
  });

  it('cone and stroke modes are different fields', () => {
    expect(bakeShellField(false)).not.toEqual(bakeShellField(true));
  });
});
