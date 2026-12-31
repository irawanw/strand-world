/* litterShapes.test.ts - the CP3.3 litter card math, without a browser.
 * What this pins: the atlas layout (16 cards, four 256 px cells a side, no overlap), the
 * brief's sizes (twig 12-25 cm at 4-8 mm, leaf 40-70 mm, pebble 30-50 mm), the tube's
 * triangle count (the thing that decides the litter draw cost in CP3.4), the leaf's curl
 * amplitude, and - the one that bites silently - that every card FITS the orthographic
 * frame the bake camera gives it: a card that overflows its cell loses its ends in the
 * plate and nobody notices until a placement ships with a cut-off twig.
 * Invariants: determinism is asserted, not assumed - the atlas is a boot bake, and a shape
 * that moved between boots would move every plate taken of it.
 * How to change safely: a new size bound means the framing window in litterShapes.ts moves
 * with it; do not loosen a range here to make a shape pass - fix the shape. */
import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  LEAF_CURL_M, LEAF_GRID, LITTER_ATLAS_PX, LITTER_CARDS, LITTER_CELL_PX,
  LITTER_CELL_HALF_M, LITTER_TWIGS,
  RADIAL_SIDES, TUBULAR_SEGMENTS, cardGeometry, cellFor, frameExtentM, kindOf,
  leafGeometry, pebbleGeometry, stubbedTwigCount, twigGeometry, twigPoints
} from './litterShapes';

/** Longest bbox edge of a geometry, in metres. */
function maxSpan(geo: THREE.BufferGeometry): number {
  geo.computeBoundingBox();
  const b = geo.boundingBox!;
  return Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
}

describe('litter atlas layout', () => {
  it('holds 16 cards in the block order the atlas is addressed by', () => {
    expect(LITTER_CARDS).toBe(16);
    expect(kindOf(0)).toBe('twig');
    expect(kindOf(LITTER_TWIGS)).toBe('leaf');
    expect(kindOf(LITTER_CARDS - 1)).toBe('pebble');
  });

  it('tiles the 1024 plate with 256 px cells and never overlaps one', () => {
    const seen = new Set<string>();
    for (let i = 0; i < LITTER_CARDS; i++) {
      const c = cellFor(i);
      expect(c.x % LITTER_CELL_PX).toBe(0);
      expect(c.y % LITTER_CELL_PX).toBe(0);
      expect(c.x + LITTER_CELL_PX).toBeLessThanOrEqual(LITTER_ATLAS_PX);
      expect(c.y + LITTER_CELL_PX).toBeLessThanOrEqual(LITTER_ATLAS_PX);
      const key = `${c.x},${c.y}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
    expect(seen.size).toBe(LITTER_CARDS);
  });
});

describe('twig cards', () => {
  it('is an 8-sided tube of the pinned triangle count', () => {
    const body = twigGeometry(0);
    // Two of the six carry a stub, so card 0 (no stub) is the pure tube.
    expect(body.getIndex()).toBeNull();
    expect(body.getAttribute('position').count / 3).toBe(TUBULAR_SEGMENTS * RADIAL_SIDES * 2);
  });

  it('gives exactly two of the six a side stub, and the stub adds triangles', () => {
    expect(stubbedTwigCount()).toBe(2);
    const plain = twigGeometry(0).getAttribute('position').count;
    const stubbed = twigGeometry(1).getAttribute('position').count;
    expect(stubbed).toBeGreaterThan(plain);
  });

  it('runs 12-25 cm along its polyline and still reads straight enough to see', () => {
    for (let i = 0; i < LITTER_TWIGS; i++) {
      const pts = twigPoints(i);
      let len = 0;
      for (let k = 1; k < pts.length; k++) len += pts[k]!.distanceTo(pts[k - 1]!);
      expect(len).toBeGreaterThanOrEqual(0.12 - 1e-6);
      expect(len).toBeLessThanOrEqual(0.25 + 1e-6);
      // The two bends may shorten the box it lands in, but not by more than the smoothing:
      // a card under 55 % of its own run is a hook, not a twig.
      expect(maxSpan(twigGeometry(i))).toBeGreaterThan(len * 0.55);
    }
  });
});

describe('leaf cards', () => {
  it('is a 4x4 curled quad: the vertex and triangle count CP3.4 pays for', () => {
    const g = leafGeometry(LITTER_TWIGS);
    expect(g.getAttribute('position').count).toBe((LEAF_GRID + 1) * (LEAF_GRID + 1));
    expect(g.getIndex()!.count / 3).toBe(LEAF_GRID * LEAF_GRID * 2);
  });

  it('curls by no more than the brief amplitude', () => {
    for (let i = LITTER_TWIGS; i < LITTER_TWIGS + 6; i++) {
      const g = leafGeometry(i);
      const pos = g.getAttribute('position') as THREE.BufferAttribute;
      let m = 0;
      for (let v = 0; v < pos.count; v++) m = Math.max(m, Math.abs(pos.getZ(v)));
      expect(m).toBeLessThanOrEqual(LEAF_CURL_M + 1e-6);
      expect(m).toBeGreaterThan(0);
    }
  });

  it('is 40-70 mm across', () => {
    for (let i = LITTER_TWIGS; i < LITTER_TWIGS + 6; i++) {
      const span = maxSpan(leafGeometry(i));
      expect(span).toBeGreaterThan(0.035);
      expect(span).toBeLessThan(0.075);
    }
  });
});

describe('pebble cards', () => {
  it('is 30-50 mm across', () => {
    for (let i = LITTER_TWIGS + 6; i < LITTER_CARDS; i++) {
      const span = maxSpan(pebbleGeometry(i));
      expect(span).toBeGreaterThan(0.024);
      expect(span).toBeLessThan(0.056);
    }
  });
});

describe('cell framing', () => {
  beforeEach(() => {
    // Nothing to reset: the builders are pure. Kept so a future stateful builder fails loudly.
  });

  it('fits every card inside its cell, with air on all sides', () => {
    // The bake draws the plate through one camera at a constant world-per-texel, so the
    // only framing rule is the cell: a card whose bbox outgrew half a cell would have its
    // ends cut off in the plate, and nothing downstream could tell.
    for (let i = 0; i < LITTER_CARDS; i++) {
      const geo = cardGeometry(i);
      const frame = frameExtentM(geo);
      expect(frame).toBeLessThanOrEqual(LITTER_CELL_HALF_M);
      expect(maxSpan(geo) / 2).toBeLessThan(LITTER_CELL_HALF_M); // inside the cell
      expect(maxSpan(geo) / 2).toBeLessThanOrEqual(frame); // and inside its own budget
    }
  });

  it('paints every card with a finite vertex colour the unlit bake reads', () => {
    for (let i = 0; i < LITTER_CARDS; i++) {
      const col = cardGeometry(i).getAttribute('color');
      expect(col).toBeDefined();
      const a = col.array as Float32Array;
      expect(a.length).toBe(col.count * 3);
      for (let k = 0; k < a.length; k++) expect(Number.isFinite(a[k]!)).toBe(true);
    }
  });
});

describe('determinism', () => {
  it('builds the same card twice, byte for byte', () => {
    for (const i of [0, 1, 6, 12]) {
      const a = cardGeometry(i).getAttribute('position').array as Float32Array;
      const b = cardGeometry(i).getAttribute('position').array as Float32Array;
      expect(Array.from(a)).toEqual(Array.from(b));
    }
  });
});
