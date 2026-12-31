/* nearWrap.test.ts - the three invariants of the
 * wrapped near-lattice window, exactly as the brief states them:
 *  (a) every slot stays within +-windowM/2 of the camera;
 *  (b) while a slot does not wrap, its drawn world position is EXACTLY the
 *      same point (blades are planted; they do not ride with the camera), and
 *      the only change it can ever suffer is a teleport of exactly +-windowM,
 *      which lands it on the far side of the window - never near the camera;
 *  (c) a slot that wraps is invisible: the wrap happens at distance >= W/2
 *      and the shader's vKeep dissolve ends at `near.farM` <= windowM/2.
 * (c) is stated as "vKeep = 0 at the wrap" because grass.vert.glsl fades over
 * [farM - fadeM, farM] and is invisible AT farM; the brief's literal
 * "farM + fadeM" is unreachable on a square window (min wrap distance is
 * windowM/2 = 4.8 m < farM + fadeM = 6 m), so what MUST hold - and what is
 * pinned - is that the fade ends no later than the window edge.
 *
 * How to change safely: these tests read GRASS_V1.nearWindow / GRASS_V1.near,
 * so retuning windowM/farM re-checks the invariant instead of freezing it.
 * If a retune makes farM > windowM/2, (c) fails on purpose: move farM in, or
 * widen the window - never edit the test. */
import { describe, expect, it } from 'vitest';
import { GRASS_V1 } from '../../config/grass';
import { mod, winMinFor, wrapDistance, wrapWorld } from './nearWrap';

const W = GRASS_V1.nearWindow.windowM;
const FAR = GRASS_V1.near.farM;
/** The vKeep rule of shaders/grass.vert.glsl, one line, so the test fails if
 * the config and the fade convention ever disagree about who is invisible. */
const vKeep = (d: number): number =>
  Math.min(1, Math.max(0, (FAR - d) / Math.max(GRASS_V1.near.fadeM, 1e-3)));

describe('nearWrap (B2)', () => {
  it('(a) every wrapped slot lies inside the window for every camera on a 0.5 m grid over one full period', () => {
    // Cameras: a 0.5 m grid over one full window period (and off-origin, so a
    // modulo that silently assumed winMin = 0 would fail). Offsets: the slot's
    // FIXED world coordinate over two full periods around the camera, on a
    // 0.6 m grid (coarser than the lattice - the math does not know about
    // slots). Raw loop, ONE expect: ~600 k points, and expect() is far too
    // slow to call per point.
    let bad = 0;
    for (let cx = 1.25; cx < 1.25 + W; cx += 0.5) {
      for (let cz = 0; cz < W; cz += 0.5) {
        const wx = winMinFor(cx, W);
        const wz = winMinFor(cz, W);
        for (let ox = cx - 2 * W; ox <= cx + 2 * W; ox += 0.6) {
          for (let oz = cz - 2 * W; oz <= cz + 2 * W; oz += 0.6) {
            const x = wrapWorld(ox, wx, W);
            const z = wrapWorld(oz, wz, W);
            if (
              Math.abs(x - cx) > W / 2 + 1e-9 ||
              Math.abs(z - cz) > W / 2 + 1e-9 ||
              x < wx - 1e-9 ||
              x >= wx + W + 1e-9
            ) {
              bad++;
            }
          }
        }
      }
    }
    expect(bad).toBe(0);
  });

  it('(b) the drawn point only ever changes by exactly +-W, and a wrap lands far', () => {
    const camX = 13.7; // arbitrary non-origin camera
    // Several slots at different phases of the window, walked in 0.1 m steps
    // for two full periods (>= 2 wraps per slot).
    for (const off of [0.0, 1.0, 3.3, 4.79, 4.81, 9.1]) {
      const o = camX + off;
      let prev = wrapWorld(o, winMinFor(camX, W), W);
      let prevDist = Math.abs(prev - camX);
      for (let step = 1; step <= 192; step++) {
        const cam = camX + step * 0.1;
        const drawn = wrapWorld(o, winMinFor(cam, W), W);
        const delta = drawn - prev;
        const wrapped = Math.abs(Math.abs(delta) - W) < 1e-9;
        if (!wrapped) {
          // No wrap: the point did not move at all (planted).
          expect(delta).toBeLessThanOrEqual(1e-9);
          expect(delta).toBeGreaterThanOrEqual(-1e-9);
        } else {
          // A teleport: it crossed the window edge. The copy lands at the far
          // edge MINUS one camera step (it re-enters the window as the window
          // moves), so both the point it left and the copy it landed on are
          // at distance >= W/2 - step. What MUST hold is that both read
          // vKeep 0 - the fade ends at farM, and W/2 - maxStep (0.1 m here,
          // ~0.15 m at a 9 m/s sprint) stays above farM 4.5.
          expect(prevDist).toBeGreaterThanOrEqual(W / 2 - 0.1 - 1e-6);
          expect(Math.abs(drawn - cam)).toBeGreaterThanOrEqual(W / 2 - 0.1 - 1e-6);
          expect(vKeep(prevDist)).toBe(0);
          expect(vKeep(Math.abs(drawn - cam))).toBe(0);
        }
        prev = drawn;
        prevDist = Math.abs(drawn - cam);
      }
    }
    // Static case: a slot inside the window draws its own fixed coordinate.
    const o = camX + 1;
    expect(wrapWorld(o, winMinFor(camX, W), W)).toBeCloseTo(o, 9);
  });

  it('(c) a wrapping slot is invisible: wrap distance >= windowM/2 >= farM, vKeep(farM) = 0', () => {
    // The minimum distance at which ANY slot can wrap is windowM/2 (camera
    // walking straight out along an axis); verify the bound and the config.
    expect(wrapDistance(0, 0, W)).toBe(W / 2);
    expect(GRASS_V1.nearWindow.windowM / 2).toBeGreaterThanOrEqual(FAR);
    expect(vKeep(FAR)).toBe(0);
    // And the whole fade band sits inside the window: a slot is fully visible
    // out to farM - fadeM and invisible from farM, both <= W/2.
    expect(FAR - GRASS_V1.near.fadeM).toBeLessThanOrEqual(W / 2);
    // A slot at the wrap distance reads vKeep 0.
    expect(vKeep(W / 2)).toBe(0);
    // mod() is the positive modulo the formula needs.
    expect(mod(-0.1, W)).toBeCloseTo(W - 0.1, 12);
    expect(mod(0, W)).toBe(0);
  });
});
