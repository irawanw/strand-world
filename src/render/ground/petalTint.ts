import type * as THREE from 'three';

/** GroundSpeciesSpec.petalTint: multiply the petal vertices (blue > green + 0.08)
 * of one leaf geometry, clamped to 1. Leaves and stems (green-dominant) keep
 * their colour. Runs once per build, before the near tiers and the impostor bake. */
export function tintPetals(geo: THREE.BufferGeometry, k: readonly [number, number, number]): void {
  const src = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
  if (!src) return;
  const c = src.clone(); // the source array may still be waiting to be written to the grow cache
  for (let i = 0; i < c.count; i++) {
    const r = c.getX(i), g = c.getY(i), b = c.getZ(i);
    if (b <= g + 0.08) continue;
    c.setXYZ(i, Math.min(1, r * k[0]), Math.min(1, g * k[1]), Math.min(1, b * k[2]));
  }
  geo.setAttribute('color', c);
}
