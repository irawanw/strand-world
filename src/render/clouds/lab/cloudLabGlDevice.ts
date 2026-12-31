/* cloudLabGlDevice.ts - WebGL2 backend for the Cloud Lab sky-cloud layer.
 * Purpose: own the RGBA16F equirect RenderTarget and wrap createCloudLabGpu's
 * raw WebGL2 passes behind the backend-neutral CloudLabDevice contract.
 * Inputs: the WebGLRenderer, map width/height; setCells(cells) from cells.dat;
 * Cloud Lab form/common/trace parameter blocks.
 * Outputs: texture = the RGBA16F RenderTarget texture sampled by lib/clouds.glsl;
 * paste passes (full map or a scissor row band) into that framebuffer. Every raw
 * GL call resets three's cached state in `finally`, so the next material draw
 * sees a clean context.
 * Invariants: the render target is not mipmapped (linear filter), S repeats,
 * T clamps; dispose() frees both the raw GL programs/volumes and the target.
 * How to change safely: keep the tiny wrapper free of cloud maths - the passes
 * and their invariants live in cloudLabGpu.ts and shaders/cloudlab/*.glsl. */
import * as THREE from 'three';
import { createCloudLabGpu, type CloudLabCommon, type CloudLabGpu, type CloudLabTrace } from './cloudLabGpu';
import type { CloudLabDevice } from './cloudLabDevice';

export class CloudLabGlDevice implements CloudLabDevice {
  readonly texture: THREE.Texture;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly gl: WebGL2RenderingContext;
  private readonly rt: THREE.WebGLRenderTarget;
  private readonly framebuffer: WebGLFramebuffer;
  private gpu: CloudLabGpu | null = null;

  constructor(renderer: THREE.WebGLRenderer, width: number, height: number) {
    this.renderer = renderer;
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.rt = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      depthBuffer: false,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      generateMipmaps: false,
    });
    this.rt.texture.colorSpace = THREE.NoColorSpace;
    this.rt.texture.wrapS = THREE.RepeatWrapping;
    this.rt.texture.wrapT = THREE.ClampToEdgeWrapping;
    renderer.setRenderTarget(this.rt);
    renderer.setRenderTarget(null);
    const props = renderer.properties.get(this.rt) as { __webglFramebuffer?: WebGLFramebuffer };
    const fb = props.__webglFramebuffer ?? null;
    if (!fb) throw new Error('[cloudLab] layer target has no WebGL framebuffer');
    this.framebuffer = fb;
    this.texture = this.rt.texture;
  }

  setCells(cells: Uint8Array): void {
    this.gpu = createCloudLabGpu(this.gl, cells);
  }

  /** A3 is WebGPU-only; the WebGL2 port keeps its original look. */
  setDetail(_data: Uint8Array): void {}

  setForm(data: Uint8Array): void {
    this.raw(() => this.gpu?.setForm(data));
  }

  bakeField(common: CloudLabCommon): void {
    this.raw(() => this.gpu?.bakeField(common));
  }

  bakeLight(common: CloudLabCommon): void {
    this.raw(() => this.gpu?.bakeLight(common));
  }

  trace(p: CloudLabTrace): void {
    const gpu = this.gpu;
    const fb = this.framebuffer;
    if (!gpu) return;
    this.raw(() => gpu.trace(p, fb));
  }

  dispose(): void {
    this.gpu?.dispose();
    this.gpu = null;
    this.rt.dispose();
  }

  /** Run raw GL work and always restore three's cached GL state afterwards. */
  private raw(fn: () => void): void {
    try {
      fn();
    } finally {
      this.renderer.resetState();
    }
  }
}
