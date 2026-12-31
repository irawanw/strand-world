/* rendererState.ts - save/restore the mutable render state a bake borrows.
 * Purpose: bake passes (pack atlas, F1 impostor) hijack target/viewport/scissor/clear/autoClear
 * and must hand the renderer back byte-identical, or the next game frame draws into an atlas.
 * Inputs: a WebGLRenderer. Outputs: a state record and a restore call.
 * Invariants: restore is safe in a finally block even if the bake throws. */
import * as THREE from 'three';

export interface RendererState {
  target: THREE.WebGLRenderTarget | null;
  viewport: THREE.Vector4;
  scissor: THREE.Vector4;
  autoClear: boolean;
  clear: THREE.Color;
  clearAlpha: number;
  /** device pixel ratio: a bake renders 1:1 into its target and must give the game's
   *  adaptive-resolution ratio back, or every later frame is drawn at the wrong size. */
  pixelRatio: number;
}

export function saveRendererState(r: THREE.WebGLRenderer): RendererState {
  return {
    target: r.getRenderTarget(),
    viewport: r.getViewport(new THREE.Vector4()).clone(),
    scissor: r.getScissor(new THREE.Vector4()).clone(),
    autoClear: r.autoClear,
    clear: r.getClearColor(new THREE.Color()).clone(),
    clearAlpha: r.getClearAlpha(),
    pixelRatio: r.getPixelRatio()
  };
}

export function restoreRendererState(r: THREE.WebGLRenderer, s: RendererState): void {
  // setPixelRatio calls setSize, which resets viewport and scissor: it must come first.
  // Only when it changed: it re-allocates the canvas and every canvas-sized buffer.
  if (r.getPixelRatio() !== s.pixelRatio) r.setPixelRatio(s.pixelRatio);
  r.setRenderTarget(s.target);
  r.setViewport(s.viewport);
  r.setScissor(s.scissor);
  r.setScissorTest(false);
  r.autoClear = s.autoClear;
  r.setClearColor(s.clear, s.clearAlpha);
}
