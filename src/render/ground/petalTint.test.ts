import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { tintPetals } from './petalTint';

describe('tintPetals', () => {
  it('tints the geometry, never the array it was built from (that one goes to the grow cache)', () => {
    const raw = new Float32Array([0.2, 0.1, 0.6, 0.2, 0.6, 0.1]);
    const geo = new THREE.BufferGeometry().setAttribute('color', new THREE.BufferAttribute(raw, 3));
    tintPetals(geo, [2, 1, 1]);
    expect(geo.getAttribute('color').getX(0)).toBeCloseTo(0.4);
    expect(geo.getAttribute('color').getX(1)).toBeCloseTo(0.2);
    expect(raw[0]).toBeCloseTo(0.2);
  });
});
