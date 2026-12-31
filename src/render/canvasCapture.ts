/* canvasCapture.ts — read the PRESENTED frame and turn it into a PNG data URL.
 * Purpose: a WebGPU canvas is not composited into a headless screenshot under
 * Chrome's documented headless WebGPU flags (`--disable-vulkan-surface` leaves the
 * canvas empty: measured with a raw WebGPU canvas cleared to red - it captures as the
 * page background), so a WebGPU plate has to come from the frame itself.
 * Method: read the FINAL presented frame, never a separate re-render
 * with its own tone map. three already configures the canvas context with
 * `usage: RENDER_ATTACHMENT | COPY_SRC`, so `getCurrentTexture()` is copyable right
 * after `renderer.render` in the same task: copyTextureToBuffer -> mapAsync -> RGBA.
 * The pixels are therefore exactly what the GPU presented: renderer tone mapping, the
 * output colour space and every pass already applied.
 * Invariants: bytesPerRow is 256-aligned (WebGPU requirement) and is de-padded here;
 * `bgra8unorm` (Chrome's preferred canvas format on this box) is swapped to RGBA;
 * alpha is forced opaque, because the canvas is opaque and a PNG of a transparent sky
 * would read as black in every viewer. No tone mapping happens here - a plate must be
 * the user's pixels.
 * How to change safely: prove the capture is honest before trusting a plate: on WebGL,
 * `page.screenshot` and this readback of the same pose must match (imgstats delta ~0).
 * The WebGPU type surface is written out below because @types/three ships
 * `GPUDevice`/`GPUCanvasContext` as EMPTY interfaces. */

/** The bytes-per-row alignment WebGPU demands for a buffer copy. */
const ROW_ALIGN = 256;

/** What a canvas readback gives back, top-down. */
export interface FramePixels {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

/** Minimal WebGPU shapes used here (see the header). */
interface GpuDeviceLike {
  createBuffer(desc: { size: number; usage: number }): {
    mapAsync(mode: number): Promise<void>;
    getMappedRange(): ArrayBuffer;
    unmap(): void;
    destroy(): void;
  };
  createCommandEncoder(): {
    copyTextureToBuffer(
      src: { texture: unknown },
      dst: { buffer: unknown; bytesPerRow: number },
      size: { width: number; height: number }
    ): void;
    finish(): unknown;
  };
  queue: { submit(buffers: unknown[]): void };
}
interface GpuCanvasContextLike {
  getCurrentTexture(): unknown;
}

const COPY_DST = 0x0008;
const MAP_READ = 0x0001;

/**
 * Read the WebGPU canvas texture the frame was just rendered into.
 * @param canvas the renderer's canvas (already configured with COPY_SRC by three)
 * @param device the renderer's GPUDevice (`renderer.backend.device`)
 * @param bgra true when the canvas format is `bgra8unorm` (Chrome's default here)
 */
export async function readWebGpuFrame(
  canvas: HTMLCanvasElement,
  device: GpuDeviceLike,
  bgra: boolean
): Promise<FramePixels> {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('webgpu') as unknown as GpuCanvasContextLike | null;
  if (ctx === null) throw new Error('readWebGpuFrame: no webgpu context on the canvas');
  const texture = ctx.getCurrentTexture();
  const bytesPerRow = Math.ceil((w * 4) / ROW_ALIGN) * ROW_ALIGN;
  const buffer = device.createBuffer({ size: bytesPerRow * h, usage: COPY_DST | MAP_READ });
  const encoder = device.createCommandEncoder();
  encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, { width: w, height: h });
  device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(MAP_READ);
  const src = new Uint8Array(buffer.getMappedRange());
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const row = y * bytesPerRow;
    for (let x = 0; x < w; x++) {
      const i = row + x * 4;
      const o = (y * w + x) * 4;
      rgba[o] = src[i + (bgra ? 2 : 0)]!;
      rgba[o + 1] = src[i + 1]!;
      rgba[o + 2] = src[i + (bgra ? 0 : 2)]!;
      rgba[o + 3] = 255; // opaque: the canvas is, and a transparent PNG reads black
    }
  }
  buffer.unmap();
  buffer.destroy();
  return { width: w, height: h, rgba };
}

/** Read the WebGL default framebuffer (the presented canvas), rows bottom-up. */
export function readWebGlFrame(
  gl: WebGL2RenderingContext,
  width: number,
  height: number
): FramePixels {
  const raw = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  const rgba = new Uint8ClampedArray(width * height * 4);
  const row = width * 4;
  for (let y = 0; y < height; y++) {
    rgba.set(raw.subarray((height - 1 - y) * row, (height - y) * row), y * row);
  }
  return { width, height, rgba };
}

/** PNG data URL from RGBA8 pixels (the page encodes it; Node only writes the bytes). */
export async function rgbaToPngDataUrl(p: FramePixels): Promise<string> {
  const img = new ImageData(p.rgba as Uint8ClampedArray<ArrayBuffer>, p.width, p.height);
  const canvas = new OffscreenCanvas(p.width, p.height);
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error('rgbaToPngDataUrl: no 2d context');
  ctx.putImageData(img, 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:image/png;base64,${btoa(binary)}`;
}
