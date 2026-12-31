/* seaOcclusion.test.ts - the stuck-sea regression (11-06 repro: at grass,
 * look down -> sea proven hidden; look back up -> sea never returned, because
 * a hidden mesh draws no query and the verdict could not refresh). Proves:
 *   1. `staleVerdict` fires on turn > 5 deg, move > 2 m, or age >= 1 s, and
 *      stays quiet for a still camera inside the window;
 *   2. the full cycle with a fake GL: a 0-sample query hides the sea, and
 *      after a stale view the reset makes `visible()` true WITHIN ONE FRAME;
 *   3. the conservative rule: a pending query never hides the sea. */
import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { SeaOcclusion, staleVerdict } from './seaOcclusion';

const CFG = { recheckS: 1, recheckM: 2, recheckDeg: 5 };
const DEG = Math.PI / 180;
/** The three WebGL2 constants this class touches, as stable numbers. */
const GLQ = { ANY_SAMPLES_PASSED: 0x8f2f, QUERY_RESULT: 0x8866, QUERY_RESULT_AVAILABLE: 0x8867 };

/** Minimal WebGL2: queries complete instantly with a fixed sample result. */
function fakeGl(result: number) {
  let next = 1;
  const gl = {
    ANY_SAMPLES_PASSED: GLQ.ANY_SAMPLES_PASSED,
    QUERY_RESULT: GLQ.QUERY_RESULT,
    QUERY_RESULT_AVAILABLE: GLQ.QUERY_RESULT_AVAILABLE,
    createQuery: () => ({ id: next++ }) as unknown as WebGLQuery,
    beginQuery: () => {},
    endQuery: () => {},
    deleteQuery: () => {},
    getQueryParameter: (q: WebGLQuery, p: number) =>
      p === GLQ.QUERY_RESULT_AVAILABLE ? true : result
  };
  return gl as unknown as WebGL2RenderingContext;
}

function fakeMesh() {
  return { onBeforeRender: null, onAfterRender: null } as unknown as THREE.Mesh;
}

/** One main-pass draw carrying the arm (what the renderer does for the mesh). */
function draw(occlusion: SeaOcclusion, mesh: THREE.Mesh): void {
  occlusion.arm();
  (mesh.onBeforeRender as () => void)();
  (mesh.onAfterRender as () => void)();
}

describe('staleVerdict', () => {
  it('is quiet for a still camera inside the window', () => {
    expect(staleVerdict(0.5, 0.4, 1, CFG)).toBe(false);
  });
  it('fires past the turn gate, not inside it', () => {
    expect(staleVerdict(0.1, 0, Math.cos(6 * DEG), CFG)).toBe(true);
    expect(staleVerdict(0.1, 0, Math.cos(4 * DEG), CFG)).toBe(false);
  });
  it('fires past the move gate', () => {
    expect(staleVerdict(0.1, 2.5, 1, CFG)).toBe(true);
    expect(staleVerdict(0.1, 1.5, 1, CFG)).toBe(false);
  });
  it('fires when the verdict goes stale on time alone', () => {
    expect(staleVerdict(1, 0, 1, CFG)).toBe(true);
  });
});

describe('SeaOcclusion stuck-sea cycle', () => {
  it('a 0-sample query hides the sea and a stale view brings it back in one frame', () => {
    const gl = fakeGl(0); // every completed query proves: nothing survived
    const mesh = fakeMesh();
    const occlusion = new SeaOcclusion(gl, mesh);

    draw(occlusion, mesh); // frame 1: issued, too young to decide
    expect(occlusion.visible()).toBe(true); // conservative while pending
    draw(occlusion, mesh); // frame 2: the oldest query decides
    expect(occlusion.visible()).toBe(false); // proven hidden
    for (let i = 0; i < 10; i++) {
      // the old bug: hidden mesh draws nothing, verdict stays false forever
      expect(occlusion.visible()).toBe(false);
    }
    // the fix: the view turned (say 30 deg) -> stale -> the owner re-arms
    // BEFORE reading the verdict, and the sea draws within the same frame.
    expect(staleVerdict(0.2, 0, Math.cos(30 * DEG), CFG)).toBe(true);
    occlusion.reset();
    expect(occlusion.visible()).toBe(true);
  });

  it('a pending query never hides the sea (conservative)', () => {
    const gl = {
      ANY_SAMPLES_PASSED: GLQ.ANY_SAMPLES_PASSED,
      QUERY_RESULT: GLQ.QUERY_RESULT,
      QUERY_RESULT_AVAILABLE: GLQ.QUERY_RESULT_AVAILABLE,
      createQuery: (): WebGLQuery => ({ id: 1 }) as unknown as WebGLQuery,
      beginQuery: () => {},
      endQuery: () => {},
      deleteQuery: () => {},
      getQueryParameter: (_q: WebGLQuery, p: number) =>
        p === GLQ.QUERY_RESULT_AVAILABLE ? false : 1
    } as unknown as WebGL2RenderingContext;
    const mesh = fakeMesh();
    const occlusion = new SeaOcclusion(gl, mesh);
    draw(occlusion, mesh);
    draw(occlusion, mesh);
    draw(occlusion, mesh);
    expect(occlusion.visible()).toBe(true); // never blocks on an unfinished query
  });
});
