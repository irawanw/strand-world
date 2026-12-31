/* r2 page helpers shared by r2Main (isolated march) and r2IntMain (march on raster ids):
 * - initR2Page: canvas + GPU + the two hero atlas textures + the single camera matrix.
 * - readAccPlate: f32 accumulation buffer (summed over N frames) -> base64 RGBA8 plate.
 */
import { initGpu, type RtGpu } from './gpu';
import { makeCam } from './camMath';
import { loadAtlasTex, type AtlasTex } from './atlasTex';

export const HERO_ALBEDO = `${import.meta.env.BASE_URL}hero3.albedo.png`;
export const HERO_NORMAL = `${import.meta.env.BASE_URL}hero3.normal.png`;

export async function initR2Page(w: number, h: number, pose: [number, number, number, number, number],
                                 urls?: { albedo: string; normal: string }):
  Promise<{ gpu: RtGpu; albedo: AtlasTex; depth: AtlasTex; cam: ReturnType<typeof makeCam> }> {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  canvas.width = w; canvas.height = h;
  const gpu = await initGpu(canvas);
  const [albedo, depth] = await Promise.all([
    loadAtlasTex(gpu, urls?.albedo ?? HERO_ALBEDO), loadAtlasTex(gpu, urls?.normal ?? HERO_NORMAL)
  ]);
  return { gpu, albedo, depth, cam: makeCam(pose, w, h) };
}

export async function readAccPlate(gpu: RtGpu, acc: GPUBuffer, w: number, h: number, n: number): Promise<string> {
  const rb = gpu.device.createBuffer({ size: w * h * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const e = gpu.device.createCommandEncoder();
  e.copyBufferToBuffer(acc, 0, rb, 0, w * h * 16);
  gpu.device.queue.submit([e.finish()]);
  await rb.mapAsync(GPUMapMode.READ);
  const src = new Float32Array(rb.getMappedRange().slice(0)); rb.unmap();
  const bytes = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    for (let k = 0; k < 3; k++) bytes[i * 4 + k] = Math.max(0, Math.min(255, src[i * 4 + k]! / n * 255));
    bytes[i * 4 + 3] = 255;
  }
  let plate = ''; for (let i = 0; i < bytes.length; i++) plate += String.fromCharCode(bytes[i]!);
  return btoa(plate); // base64 so the runner's Buffer.from(...,'base64') decodes it correctly
}
