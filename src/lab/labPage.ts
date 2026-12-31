/* labPage.ts - shared plumbing for the WebGPU lab pages (flowerlab, …).
 * Purpose: size the canvas (?w=&h= fixed for shots, else the window) and
 *   expose the window.__STRAND { info, setPose, captureFrame } contract that
 *   tools/fastshot.mjs --page / fastshot_planner.mjs --url wait on. It mirrors
 *   the GAME's contract shape (src/app/strandApi.ts): gpuBackend is an OBJECT
 *   { requested, actual, timing } and captureFrame reads the presented frame,
 *   because a headless page.screenshot cannot composite a WebGPU canvas.
 * Invariants: lab-only; the game never imports this. info() must report a
 *   rising `frame` and pending 0, or the shot tool waits forever; captureFrame
 *   must return a PNG data URL of the canvas (WebGPU readback or WebGL2).
 * How to change safely: keep the info() field names - the shot tools read them. */
import type * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { readWebGpuFrame, readWebGlFrame, rgbaToPngDataUrl } from '../render/canvasCapture';

/** Fit the renderer + camera to ?w=&h= or the window, now and on resize. */
export function fitLabCanvas(renderer: WebGPURenderer, camera: THREE.PerspectiveCamera, q: URLSearchParams): void {
  const fit = (): void => {
    const w = Number(q.get('w')) || window.innerWidth, h = Number(q.get('h')) || window.innerHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', fit);
  fit();
}

type GpuDeviceLike = Parameters<typeof readWebGpuFrame>[1];

/** Install window.__STRAND for the shot tools; poses are fixed on lab pages. */
export function installLabShotContract(
  camera: THREE.Camera,
  frame: () => number,
  renderer: WebGPURenderer,
  redraw: () => void
): void {
  const host = renderer as unknown as { backend?: { device?: GpuDeviceLike }; domElement: HTMLCanvasElement };
  const isGpu = host.backend?.device !== undefined;
  const capture = async (): Promise<string> => {
    redraw();
    const canvas = host.domElement;
    if (isGpu && host.backend?.device) {
      const gpu = (navigator as unknown as { gpu?: { getPreferredCanvasFormat(): string } }).gpu;
      const bgra = gpu?.getPreferredCanvasFormat() === 'bgra8unorm';
      return rgbaToPngDataUrl(await readWebGpuFrame(canvas, host.backend.device, bgra));
    }
    const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
    if (gl === null) throw new Error('lab captureFrame: no gpu context');
    return rgbaToPngDataUrl(readWebGlFrame(gl, Math.max(1, canvas.width), Math.max(1, canvas.height)));
  };
  Object.assign(window, {
    __STRAND: {
      info: () => ({
        gpuBackend: {
          requested: 'webgpu',
          actual: isGpu ? 'webgpu' : 'webgl',
          timing: isGpu ? 'webgpu_timestamp' : 'ext_disjoint_timer_query'
        },
        frame: frame(), pending: 0, inFlight: 0, cpuFrameMs: 0,
        camX: camera.position.x, camY: camera.position.y, camZ: camera.position.z
      }),
      setPose: () => { /* fixed framing on lab pages */ },
      captureFrame: capture
    }
  });
}
