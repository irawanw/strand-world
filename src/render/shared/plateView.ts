/* plateView.ts - pin still bake plates (canvases of texels) to the page corner.
 *
 * Purpose: the one style block shared by the lab plates (`?dbg=clumpatlas=1`,
 * `?dbg=plumecard=1`): fixed top-left, `image-rendering: pixelated` so a reviewer
 * counts texels instead of a resampled blur, above every UI element.
 * Inputs: a canvas already filled with the plate; its texel size; the integer/float
 * CSS scale. Outputs: the canvas appended to <body>.
 * Invariants: lab-only - callers gate on their `?dbg=` flag; nothing per-frame. */

/** linear albedo -> the byte a monitor shows. The texture stays linear; only the plate
 * is encoded, because a 0.15 linear albedo printed as byte 38 is unreadable.
 * (RP4: moved here from the deleted grass/clumpAtlasView.ts - the still plates need it.) */
export function toByte(v: number): number {
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.round(255 * Math.min(1, Math.max(0, s)));
}

/** Place `canvas` (w x h texels, already painted) at the page corner at `scale`. */
export function pinPlateCanvas(canvas: HTMLCanvasElement, w: number, h: number, scale: number): void {
  canvas.style.position = 'fixed';
  canvas.style.left = '4px';
  canvas.style.top = '4px';
  canvas.style.width = `${Math.round(w * scale)}px`;
  canvas.style.height = `${Math.round(h * scale)}px`;
  canvas.style.imageRendering = 'pixelated';
  canvas.style.zIndex = '9999';
  canvas.style.border = '2px solid magenta';
  canvas.style.background = '#000';
  document.body.appendChild(canvas);
}

/** A w x h canvas + 2D context + blank ImageData, or null if the context is gone.
 * The shared preamble of every still plate (clumpAtlasView, pinRgba8Plate). */
export function newPlate(w: number, h: number):
  { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; img: ImageData } | null {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return null;
  return { canvas, ctx, img: ctx.createImageData(w, h) };
}

/** Composite an RGBA8 read-back (row 0 = texture BOTTOM) over black onto a pinned
 * plate: alpha IS a card's coverage, so a=0 texels show black - what a card will
 * show around its subject. `toByte` prints the linear bytes legibly. */
export function pinRgba8Plate(px: Uint8Array, w: number, h: number, scale: number): void {
  const plate = newPlate(w, h);
  if (plate === null) return;
  const { canvas, ctx, img } = plate;
  for (let y = 0; y < h; y++) {
    const src = (h - 1 - y) * w * 4;
    for (let x = 0; x < w; x++) {
      const j = (y * w + x) * 4, i = src + x * 4;
      const a = (px[i + 3] ?? 0) / 255;
      img.data[j] = toByte(((px[i] ?? 0) / 255) * a);
      img.data[j + 1] = toByte(((px[i + 1] ?? 0) / 255) * a);
      img.data[j + 2] = toByte(((px[i + 2] ?? 0) / 255) * a);
      img.data[j + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  pinPlateCanvas(canvas, w, h, scale);
}
