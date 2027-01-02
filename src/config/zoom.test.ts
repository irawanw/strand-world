/* zoom.test.ts - Step G: zoom eases toward the telephoto fov and back, frame-rate independent. */
import { describe, it, expect } from 'vitest';
import { easeZoom, ZOOM_V1 } from './zoom';

describe('easeZoom', () => {
  it('is the identity at dt=0 and moves toward the target', () => {
    expect(easeZoom(1, false, 0)).toBe(1);
    expect(easeZoom(1, true, 0)).toBe(1);
    expect(easeZoom(1, true, 0.1)).toBeLessThan(1);
    expect(easeZoom(0.3, false, 0.1)).toBeGreaterThan(0.3);
  });
  it('is frame-rate independent over the same elapsed time', () => {
    let a = 1, b = 1;
    for (let i = 0; i < 10; i++) a = easeZoom(a, true, 0.01);
    b = easeZoom(b, true, 0.1);
    expect(a).toBeCloseTo(b, 5);
  });
  it('converges to the configured fov ratio and back to 1', () => {
    let z = 1; for (let i = 0; i < 200; i++) z = easeZoom(z, true, 1 / 60);
    expect(z).toBeCloseTo(ZOOM_V1.fovDeg / 70, 4);
    for (let i = 0; i < 200; i++) z = easeZoom(z, false, 1 / 60);
    expect(z).toBeCloseTo(1, 4);
  });
});

it('arrives at its target within two seconds and then stands still', () => {
  let z = 0.82;
  for (let t = 0; t < 2.2; t += 1 / 60) z = easeZoom(z, false, 1 / 60);
  expect(z).toBe(1);
});
