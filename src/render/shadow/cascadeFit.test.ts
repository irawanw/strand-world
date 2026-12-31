/* cascadeFit.test.ts - the shadow-cascade placement math (docs/realism/R1_light_shadow.md
 * CP1.1, SHADING.md §4). What it guards, in the order the brief lists it:
 *  1. the bounding sphere really contains all 8 corners of its slice - if it does not, a
 *     cascade clips geometry that is on screen and the shadow simply ends in mid-air;
 *  2. the radius does not depend on where the camera looks (rotation invariance). This is
 *     the ONLY reason the cover is a sphere and not a box, so if it ever regresses, turning
 *     the head will resize the cascade and the texel grid will swim;
 *  3. the texel snap moves the centre by less than one texel across the light and by exactly
 *     nothing ALONG the light - a slide along the sun shifts every depth in the map between
 *     frames, which is the swim the snap exists to prevent;
 *  4. the light basis is orthonormal, including with the sun at straight-up, where the
 *     obvious reference axis is degenerate;
 *  5. the bias matrices map clip space onto texture space, with WebGPU keeping its [0,1]
 *     depth and flipping V - a typo there is invisible in a unit test but mirrors or
 *     displaces every shadow footprint.
 * How to change safely: these asserts are stated against the module's own outputs, never
 * against a hard-coded centre, so changing the derivation means re-deriving the corner
 * formula below, not pasting new numbers. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  lightBasis,
  placeCascade,
  SHADOW_BIAS,
  SHADOW_BIAS_WEBGPU,
  shadowBiasFor,
  sliceSphere,
  snapToTexel,
  type CascadePlacement,
  type LightBasis
} from './cascadeFit';

const FOV_DEG = 70;
const ASPECT = 16 / 9;
/** The three slices R1 ships (docs/realism/R1_light_shadow.md CP1.2). */
const SLICES: ReadonlyArray<readonly [number, number]> = [
  [0.3, 10],
  [10, 40],
  [40, 160]
];

/** The 8 corners of a slice in view space: two rectangles at near and far. */
function sliceCorners(near: number, far: number): THREE.Vector3[] {
  const t = Math.tan(THREE.MathUtils.degToRad(FOV_DEG) * 0.5);
  const out: THREE.Vector3[] = [];
  for (const d of [near, far]) {
    const hh = d * t;
    const hw = hh * ASPECT;
    for (const sx of [-hw, hw]) for (const sy of [-hh, hh]) out.push(new THREE.Vector3(sx, sy, d));
  }
  return out;
}

function newPlacement(): CascadePlacement {
  return { center: new THREE.Vector3(), radius: 0, texelM: 0, basis: {
    right: new THREE.Vector3(), up: new THREE.Vector3() } };
}

describe('cascadeFit (RL1.1)', () => {
  it('covers all 8 corners of every slice', () => {
    for (const [near, far] of SLICES) {
      const s = sliceSphere(FOV_DEG, ASPECT, near, far);
      expect(s.zc).toBeGreaterThanOrEqual(near);
      expect(s.zc).toBeLessThanOrEqual(far);
      for (const c of sliceCorners(near, far)) {
        const d = new THREE.Vector3(0, 0, s.zc).distanceTo(c);
        expect(d).toBeLessThanOrEqual(s.r + 1e-6);
      }
    }
  });

  it('has a radius that ignores where the camera looks', () => {
    const sun = new THREE.Vector3(0.3, 0.9, 0.3).normalize();
    const pos = new THREE.Vector3(-1813.72, 19.25, -4050.18);
    const a = newPlacement();
    const b = newPlacement();
    const f0 = new THREE.Vector3(0, 0, -1);
    const f1 = f0.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(10));
    placeCascade(FOV_DEG, ASPECT, pos, f0, 10, 40, sun, 2048, a);
    placeCascade(FOV_DEG, ASPECT, pos, f1, 10, 40, sun, 2048, b);
    expect(b.radius).toBe(a.radius);
    expect(b.texelM).toBe(a.texelM);
    // ...while the centre does follow the view, which is what keeps the cascade near the eye.
    expect(b.center.distanceTo(a.center)).toBeGreaterThan(0);
  });

  it('snaps across the light but never along it', () => {
    const sun = new THREE.Vector3(0.3, 0.5, 0.8).normalize();
    const basis: LightBasis = { right: new THREE.Vector3(), up: new THREE.Vector3() };
    lightBasis(sun, basis);
    const texelM = 0.4;
    const p = new THREE.Vector3(12.37, 4.19, -8.61);
    const out = new THREE.Vector3();
    snapToTexel(p, sun, basis, texelM, out);
    const d = out.clone().sub(p);
    expect(Math.abs(d.dot(basis.right))).toBeLessThan(texelM);
    expect(Math.abs(d.dot(basis.up))).toBeLessThan(texelM);
    expect(Math.abs(d.dot(sun))).toBeLessThan(1e-9);
    // and it is a real snap: the centre sits on the grid, so re-snapping is a no-op.
    const again = new THREE.Vector3();
    snapToTexel(out, sun, basis, texelM, again);
    expect(again.distanceTo(out)).toBeLessThan(1e-9);
  });

  it('builds an orthonormal basis, overhead sun included', () => {
    for (const raw of [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0.3, 0.5, 0.8)]) {
      const basis: LightBasis = { right: new THREE.Vector3(), up: new THREE.Vector3() };
      lightBasis(raw, basis);
      expect(basis.right.length()).toBeCloseTo(1, 6);
      expect(basis.up.length()).toBeCloseTo(1, 6);
      expect(Math.abs(basis.right.dot(basis.up))).toBeLessThan(1e-9);
      expect(Math.abs(basis.right.dot(raw))).toBeLessThan(1e-9);
      // right-handed and looking down the sun: right x up == the sun DIRECTION (raw may be
      // un-normalized, which is why the compare uses the normalized sun).
      const cross = basis.right.clone().cross(basis.up);
      expect(cross.distanceTo(raw.clone().normalize())).toBeLessThan(1e-6);
    }
  });

  it('maps clip space onto the shadow map', () => {
    const lo = new THREE.Vector3(-1, -1, -1).applyMatrix4(SHADOW_BIAS);
    const hi = new THREE.Vector3(1, 1, 1).applyMatrix4(SHADOW_BIAS);
    expect(lo.distanceTo(new THREE.Vector3(0, 0, 0))).toBeLessThan(1e-9);
    expect(hi.distanceTo(new THREE.Vector3(1, 1, 1))).toBeLessThan(1e-9);
  });

  it('flips Y and keeps Z on WebGPU, whose clip depth is already [0,1]', () => {
    // three's ShadowNode flips the receiver's V (`shadowCoord.y.oneMinus()`); our
    // lib/shadow.glsl samples p.xy raw, so the same flip lives in the matrix.
    expect(SHADOW_BIAS_WEBGPU.elements[14]).toBe(0);
    const lo = new THREE.Vector3(-1, -1, 0).applyMatrix4(SHADOW_BIAS_WEBGPU);
    const hi = new THREE.Vector3(1, 1, 1).applyMatrix4(SHADOW_BIAS_WEBGPU);
    expect(lo.distanceTo(new THREE.Vector3(0, 1, 0))).toBeLessThan(1e-9);
    expect(hi.distanceTo(new THREE.Vector3(1, 0, 1))).toBeLessThan(1e-9);
    const gl = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 3);
    const wg = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 3);
    wg.coordinateSystem = THREE.WebGPUCoordinateSystem;
    expect(shadowBiasFor(gl)).toBe(SHADOW_BIAS);
    expect(shadowBiasFor(wg)).toBe(SHADOW_BIAS_WEBGPU);
  });

});
