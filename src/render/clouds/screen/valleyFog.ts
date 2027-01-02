/* valleyFog.ts - the fog, the crater smoke and the high cloud of the place the player is in, for webgpuApply.wgsl.
 * Purpose: holds the row (config/placeScenes.ts) and where it lies in the frame; packs the uniforms; makes the
 *   tiling noise of the fog's top and the map of the distance to its basin's outline.
 * Inputs: setPlaceAir when a place opens; the hour (U-free: the caller hands it in). Outputs: packFog, fogNoise, shoreMap.
 * Invariants: without a row the share is 0 and the shader reads nothing. The noise tiles in both directions.
 * How to change safely: keep the order of packFog and SHORE_M in step with webgpuValleyFog.wgsl. */
import { fogShare, type PlaceScene, type ValleyFog } from '../../../config/placeScenes';

let scene: PlaceScene = {}, at = { x: 0, z: 0 }, hour = 12;
export function setPlaceAir(s: PlaceScene, origin: { x: number; z: number }): void { scene = s; at = origin; }
export function setFogHour(h: number): void { hour = h; }

/** A square round the basin (the place's metres), wide enough that the fog has dived away at its rim. */
const ROUND_M = 900;
export function fogBox(shore: ValleyFog['shore']): { x: number; z: number; half: number } {
  const xs = shore.map((p) => p[0]), zs = shore.map((p) => p[1]);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2, z = (Math.min(...zs) + Math.max(...zs)) / 2;
  return { x, z, half: Math.max(...shore.map((p) => Math.hypot(p[0] - x, p[1] - z))) + ROUND_M };
}
/** Metres from the outline, negative inside. */
export function shoreDistance(shore: ValleyFog['shore'], x: number, z: number): number {
  let best = Infinity, inside = false;
  for (let i = 0, j = shore.length - 1; i < shore.length; j = i++) {
    const [ax, az] = shore[i]!, [bx, bz] = shore[j]!, ex = bx - ax, ez = bz - az;
    const t = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez)));
    best = Math.min(best, Math.hypot(x - ax - t * ex, z - az - t * ez));
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside ? -best : best;
}

export function packFog(seconds: number): number[] {
  const f = scene.fog, s = scene.smoke, h = scene.high, drift = seconds * 2.2;
  const box = f && fogBox(f.shore);
  return [...(f && box ? [f.topY, f.reliefM, f.sigma, drift, at.x + box.x, at.z + box.z, box.half, fogShare(f, hour)] : [0, 0, 0, drift, 0, 0, 1, 0]),
    ...(s ? [at.x + s.x, s.y, at.z + s.z, s.heightM, s.lean[0], s.lean[1], s.radiusM, s.sigma] : [0, 0, 0, 0, 0, 0, 0, 0]),
    ...(h ? [h.share, ...h.clearTo, h.y] : [0, 0, 0, 0])];
}

/** Metres of outline distance the map's 0..1 stands for. */
const SHORE_M = 1600, SHORE_N = 256;
/** The distance map, drawn again when another place opens. */
export function shoreMap(device: GPUDevice): { readonly tex: GPUTexture; update(): void } {
  const n = SHORE_N, tex = device.createTexture({ size: [n, n], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  let drawn: ValleyFog | undefined;
  return { tex, update(): void {
    const f = scene.fog;
    if (!f || f === drawn) return;
    drawn = f;
    const { x, z, half } = fogBox(f.shore), px = new Uint8Array(n * n), m = (i: number): number => ((i + 0.5) / n * 2 - 1) * half;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const d = shoreDistance(f.shore, x + m(i), z + m(j)) / SHORE_M + 0.5;
      px[j * n + i] = Math.round(255 * Math.min(1, Math.max(0, d)));
    }
    device.queue.writeTexture({ texture: tex }, px, { bytesPerRow: n }, [n, n]);
  } };
}

const N = 256;
/** Value noise of `cells` x `cells` with smooth joints, tiling. */
function octave(cells: number, seed: number): (u: number, v: number) => number {
  // worked out once a joint: the texels ask for each of them thousands of times
  const joint = Float64Array.from({ length: cells * cells }, (_, k) => {
    const s = Math.sin((k % cells) * 127.1 + Math.floor(k / cells) * 311.7 + seed) * 43758.5453;
    return s - Math.floor(s);
  });
  const r = (i: number, j: number): number => joint[(j % cells) * cells + (i % cells)]!;
  const e = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  return (u, v) => {
    const x = u * cells, y = v * cells, i = Math.floor(x), j = Math.floor(y), s = e(x - i), t = e(y - j);
    return (r(i, j) * (1 - s) + r(i + 1, j) * s) * (1 - t) + (r(i, j + 1) * (1 - s) + r(i + 1, j + 1) * s) * t;
  };
}
/** r: the broad swell; g: streaks, folded by the swell. */
export function fogNoise(device: GPUDevice): GPUTexture {
  const px = new Uint8Array(N * N * 4), swell = [3, 6, 12, 24].map((c, i) => octave(c, i * 17.3));
  const streak = [5, 10, 20, 40, 80].map((c, i) => octave(c, 91 + i * 11.7));
  const sum = (o: readonly ((u: number, v: number) => number)[], u: number, v: number): number =>
    o.reduce((a, f, i) => a + f(u, v) * 0.5 ** i, 0) / (2 - 0.5 ** (o.length - 1));
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = i / N, v = j / N, a = sum(swell, u, v), b = sum(streak, u + 0.16 * a, v + 0.1 * a), k = (j * N + i) * 4;
    px[k] = Math.round(255 * a); px[k + 1] = Math.round(255 * b); px[k + 3] = 255;
  }
  const t = device.createTexture({ size: [N, N], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: t }, px, { bytesPerRow: N * 4 }, [N, N]);
  return t;
}
