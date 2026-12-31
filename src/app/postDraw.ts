/* postDraw.ts - the main draw of a frame, with or without the CP1.10 post pass.
 * Purpose: App's renderFrame must do one of two things - draw the scene to the
 * canvas under three's per-material ACES (every live page, and real mode with
 * `?rk=POST`), or draw it into the half-float target and composite (CP1.10).
 * Those two paths differ in three lines and one timer segment, which is exactly
 * the size of a bug that is invisible until someone compares plates, so they live
 * here, side by side, instead of inside an if in App.
 * Inputs: the scene, camera, renderer, the post system (null = the old path), the
 * frame's GPU timer, the `?split` debug flag, and the exposure the rig computed.
 * Outputs: one drawn frame. On the post path the caller's timer segment covers
 * the scene draw and this file opens `r:post` for the composite, which the
 * caller's `timer.end()` closes - one open, one close, on both paths.
 * Invariants:
 * - The old path still writes `toneMappingExposure`. On the post path it must NOT:
 *   the renderer is on NoToneMapping there, so the write would be inert anyway,
 *   and the composite owns the exposure (`post.exposure` multiplies it).
 * - `?split` (the part-by-part debug view) keeps the old path even in real mode:
 *   it draws the scene five times with its own autoClear juggling, and a target
 *   that is resolved after the last of those draws would tone-map only the last.
 * - `splitFrame` increments only when a split actually drew, so the alternation
 *   the view shows is frames, not calls.
 * How to change safely: any new pass that must land between the scene and the
 * canvas goes inside PostSystem (bloom, grade), not here - this file's job is to
 * choose the path, not to grow one. */
import type * as THREE from 'three';
import type { PassTimer } from '../debug/passTimer';
import { POST_SEGMENT } from '../render/post/postSystem';

/** The two calls App makes around the main draw; both backends provide them. */
export interface PostPath {
  beginScene(): void;
  composite(exposure: number): void;
  /** Main scene render target (used by warm compiles to match the live context). */
  sceneTarget(): THREE.RenderTarget | null;
  dispose(): void;
}
import { renderSplit } from './renderSplit';
import { armAppSplit, markMain, endSplitFrame } from '../debug/appSplit';

/** What the main draw asks of the renderer - the same narrow shape renderSplit
 * uses, so neither file is tied to a backend. */
export interface MainDrawRenderer {
  render(scene: THREE.Scene, camera: THREE.Camera): void;
  toneMappingExposure: number;
  autoClear: boolean;
}

/** Everything drawMainFrame needs; App builds it once and reuses it every frame. */
export interface MainFrame {
  readonly renderer: MainDrawRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;
  /** null (or absent) on every live page: the frame then takes the old path. */
  readonly post: PostPath | null;
  readonly timer: PassTimer | null;
  readonly split: boolean;
  splitFrame: number;
}

export function drawMainFrame(f: MainFrame, exposure: number): void {
  // `?split=1` only: arms the per-pass main-thread split (debug/appSplit.ts) and
  // prices this draw. Inert on every other URL.
  armAppSplit(f.renderer, f.camera);
  const t0 = performance.now();
  if (f.post !== null && !f.split) {
    f.post.beginScene();
    f.renderer.render(f.scene, f.camera);
    f.timer?.end(); // the scene draw is done; what follows is the composite
    f.timer?.begin(POST_SEGMENT);
    f.post.composite(exposure);
    markMain(performance.now() - t0); // the whole main draw: scene target + composite
    endSplitFrame();
    return;
  }
  f.renderer.toneMappingExposure = exposure;
  if (f.split) renderSplit(f.renderer, f.scene, f.camera, f.splitFrame++);
  else f.renderer.render(f.scene, f.camera);
  markMain(performance.now() - t0);
  endSplitFrame();
}
