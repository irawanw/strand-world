/* bakeSession.ts - save and restore the renderer around an offscreen atlas bake.
 *
 * Purpose: every bake (8-view tree impostors, 2-view bush cards) must leave the
 * WebGLRenderer exactly as it found it - target, clear state, viewport, scissor
 * - or the next frame draws the main scene into the atlas. impostorBake.ts and
 * bushAssets.ts each carried the same save/begin/restore block (R10,
 * docs/REFACTOR_HANDOFF.md 4); this is the single copy.
 * Inputs: the renderer, the render target to own, and the bake material to
 * dispose when done.
 * Outputs: a session with `cell` (scissor + viewport + clear one atlas cell),
 * `fullViewport` (scissor test off, whole target - for the mipmap request) and
 * `end` (unbind, restore, dispose the material).
 * Invariants:
 * - The session binds `rt` in its constructor; construct it AFTER the target
 *   and material exist, and call `end` on every exit path (the bakes have no
 *   throw between begin and end today - keep it that way or add try/finally).
 * - three has no scissorTest getter; the renderer's resting state is off,
 *   which is what every other system leaves behind, so `end` sets it off.
 * How to change safely: both callers (impostorBake.bakeAtlas,
 * bushAssets.bakeAtlas) must stay pixel-identical - gate with
 * `node tools/golden.mjs --label X --against baseline`. */
import * as THREE from 'three';

export interface BakeSession {
  /** Scissor + viewport + clear one ATLAS_CELL-sized cell at (x, y). */
  cell(x: number, y: number, sizePx: number): void;
  /** Scissor test off, viewport over the whole target (keeps `rt` bound). */
  fullViewport(widthPx: number, heightPx: number): void;
  /** Restore the renderer to what it was before the bake and dispose `mat`. */
  end(): void;
}

export function createBakeSession(
  renderer: THREE.WebGLRenderer,
  rt: THREE.WebGLRenderTarget,
  mat: THREE.ShaderMaterial
): BakeSession {
  const prevTarget = renderer.getRenderTarget();
  const prevAutoClear = renderer.autoClear;
  const prevViewport = renderer.getViewport(new THREE.Vector4());
  const prevScissor = renderer.getScissor(new THREE.Vector4());
  const prevClear = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();

  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;
  renderer.setScissorTest(true);

  return {
    cell(x, y, sizePx) {
      renderer.setScissor(x, y, sizePx, sizePx);
      renderer.setViewport(x, y, sizePx, sizePx);
      renderer.clear(true, true, false);
    },
    fullViewport(widthPx, heightPx) {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, widthPx, heightPx);
    },
    end() {
      renderer.setRenderTarget(prevTarget);
      renderer.setViewport(prevViewport);
      renderer.setScissor(prevScissor);
      renderer.setScissorTest(false);
      renderer.autoClear = prevAutoClear;
      renderer.setClearColor(prevClear, prevAlpha);
      mat.dispose();
    }
  };
}

/** The bake's one-mesh scene + session: the subject mesh (already built with the
 * bake material) gets frustum culling off - a single draw is never culled usefully
 * and the bake camera sits inside its bbox - and is swapped per cell by assigning
 * `mesh.geometry`. Both bakes (impostorBake, bushAssets) start here. */
export function bakeOneMesh(
  renderer: THREE.WebGLRenderer,
  rt: THREE.WebGLRenderTarget,
  mat: THREE.ShaderMaterial,
  mesh: THREE.Mesh
): { scene: THREE.Scene; session: BakeSession } {
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  return { scene, session: createBakeSession(renderer, rt, mat) };
}

/** An RGBA8 bake target: linear-filtered, clamp-to-edge, no mips, no depth. The
 * full-screen field bakes (macroTexture's colour field, horizonBake's skyline map)
 * want exactly this, and a texel of either is sampled as data, not displayed. */
export function bakeTarget(px: number): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(px, px, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    generateMipmaps: false,
    depthBuffer: false
  });
}

/** The full-screen field bake's draw: one NDC triangle (-1..3) in a scene of its
 * own. Hand `mat` to createBakeSession (it disposes the material on end()) and
 * dispose `mesh.geometry` when the bake is done; the camera is a plain ortho -1..1. */
export function bakeFieldQuad(mat: THREE.Material): { scene: THREE.Scene; mesh: THREE.Mesh } {
  const mesh = new THREE.Mesh(
    new THREE.BufferGeometry().setAttribute(
      'position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)),
    mat
  );
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  return { scene, mesh };
}
