/* OAK1-L9b: the bark uv wrap. The one thing that must never happen is the wrap touching the
 * leaf cards: their uv indexes ez-tree's leaf sprite, so moving it would move every leaf in the
 * crown. The second is that the wrap is a no-op when the row says 1 - the shipped look. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { wrapBarkUv } from './barkUv';

function twoVertTree(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array([0, 1]), 1));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0.2, 0.4, 0.6, 0.8]), 2));
  return g;
}

describe('the bark uv wrap (OAK1-L9b)', () => {
  it('wraps the bark only and leaves the leaf cards alone', () => {
    const g = twoVertTree();
    expect(wrapBarkUv(g, 0, { axis: 'x', factor: 0.6, swap: false })).toBe(1);
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    expect(uv.getX(0)!).toBeCloseTo(0.12, 5);
    expect(uv.getY(0)!).toBeCloseTo(0.4, 5);
    expect(uv.getX(1)!).toBeCloseTo(0.6, 5);
    expect(uv.getY(1)!).toBeCloseTo(0.8, 5);
  });

  it('swaps the two components when the row asks, and is identity at factor 1', () => {
    const g = twoVertTree();
    wrapBarkUv(g, 0, { axis: 'x', factor: 1, swap: true });
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    expect(uv.getX(0)!).toBeCloseTo(0.4, 5);
    expect(uv.getY(0)!).toBeCloseTo(0.2, 5);
    expect(uv.getX(1)!).toBeCloseTo(0.6, 5); // the card is untouched by the swap too
  });
});
