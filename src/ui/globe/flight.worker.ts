/* flight.worker.ts - draws the flight round the Earth, away from the page.
 * Purpose: the page is busy for seconds building the new place; a globe drawn here keeps moving.
 * Inputs: { canvas, w, h, earth (address of the whole-Earth picture), from, to } once, then 'ready' when the
 *   new place stands. Outputs: 'drawn' after the first picture, 'there' once the camera is down in the cloud.
 * Invariants: always ends with 'there', also without WebGL or without network (the squares of sharper ground
 *   are extras: each fades in when it has come). The colours are tools/bake_globe.py's.
 * How to change safely: the way is flightPath.ts (tested), the picture flight.frag.glsl. */
import frag from './flight.frag.glsl?raw';
import { flightAt, newFlight, type FlightView } from './flightPath';
import { fetchTiles } from '../../workers/groundTiles';
import { tilesFor, TILE_PX, type GeoPoint, type Tiles } from '../../world/earth/place';

export interface FlightStart { canvas: OffscreenCanvas; w: number; h: number; earth: string; from: GeoPoint; to: GeoPoint }
const scope = self as unknown as { postMessage(m: 'drawn' | 'there'): void; onmessage: ((e: MessageEvent) => void) | null };
const RAD = Math.PI / 180;
/** Sharper ground round each end: tile zoom, tiles a side, how hard slopes are shaded. */
const NEAR = [{ zoom: 8, side: 4, relief: 2.4 }, { zoom: 11, side: 4, relief: 1.4 }] as const;
const LAND: readonly (readonly [number, number, number, number])[] = [
  [-500, 62, 92, 50], [0, 70, 104, 54], [300, 98, 122, 66], [900, 140, 134, 88],
  [2000, 142, 116, 86], [3500, 150, 136, 122], [5000, 226, 228, 226], [9000, 250, 250, 250]
];
let ready = false, readyAt: number | null = null, t0 = 0;
const clock = (): number => (performance.now() - t0) / 1000;
/** While the sharper ground under the camera is still on its way, the flight goes at this pace, for so many seconds at most. */
const SLOW = { pace: 0.12, upToS: 5 };

/** Colour for every metre step of height, 0..9000. */
function landTable(): Uint8ClampedArray {
  const out = new Uint8ClampedArray(9001 * 3);
  for (let h = 0, k = 0; h <= 9000; h++) {
    while (k < LAND.length - 2 && h > LAND[k + 1]![0]) k++;
    const a = LAND[k]!, b = LAND[k + 1]!, t = (h - a[0]) / (b[0] - a[0]);
    for (let c = 0; c < 3; c++) out[h * 3 + c] = a[c + 1]! + (b[c + 1]! - a[c + 1]!) * t;
  }
  return out;
}

/** A square of tiles as a shaded picture. In the tropics the same height is greener. */
function paint(tiles: Tiles, side: number, metresPerPx: number, relief: number, lat: number): ImageData {
  const n = side * TILE_PX, px = new Uint8ClampedArray(n * n * 4), land = landTable();
  const warm = Math.min(1, Math.max(0.45, Math.abs(lat) / 40)), k = relief / (2 * metresPerPx);
  tiles.forEach((t, i) => {
    const ox = (i % side) * TILE_PX, oy = Math.floor(i / side) * TILE_PX;
    for (let y = 0, o = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++, o++) {
      const q = ((oy + y) * n + ox + x) * 4, h = t ? t[o]! : 0;
      px[q + 3] = 255;
      if (!t || Math.abs(h) <= 0.5) { px[q] = 24; px[q + 1] = 62; px[q + 2] = 98; continue; }
      const gx = t[x < TILE_PX - 1 ? o + 1 : o]! - t[x > 0 ? o - 1 : o]!, gy = t[y < TILE_PX - 1 ? o + TILE_PX : o]! - t[y > 0 ? o - TILE_PX : o]!;
      const shade = Math.min(1.4, Math.max(0.55, 1 + (gx + gy) * k)), c = Math.min(9000, Math.max(0, Math.round(h * warm))) * 3;
      for (let j = 0; j < 3; j++) px[q + j] = land[c + j]! * shade;
    }
  });
  return new ImageData(px, n, n);
}

interface Square { tex: WebGLTexture; rect: [number, number, number, number]; at: number }

function program(gl: WebGL2RenderingContext): WebGLProgram {
  const p = gl.createProgram();
  const add = (type: number, src: string): void => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
  };
  add(gl.VERTEX_SHADER, '#version 300 es\nvoid main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0; gl_Position = vec4(p, 0.0, 1.0); }');
  add(gl.FRAGMENT_SHADER, frag);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.error('flight picture', gl.getProgramInfoLog(p));
  return p;
}

function texture(gl: WebGL2RenderingContext, unit: number, img: TexImageSource, wrapX: boolean): WebGLTexture {
  const t = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapX ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

/** Fetch the sharper squares, the coming ones first needed first. */
async function loadSquares(gl: WebGL2RenderingContext, ends: readonly GeoPoint[], out: (Square | null)[]): Promise<void> {
  await Promise.all(ends.flatMap((p, e) => NEAR.map(async ({ zoom, side, relief }, k) => {
    const mid = tilesFor(p, { n: 1, cellM: 1, cx: 0, cz: 0, zoom }), world = 2 ** zoom;
    // the corner nearest to the place, so the place is near the middle of an even square
    const fx = ((p.lon + 180) / 360) * world, fy = (0.5 - Math.asinh(Math.tan(p.lat * RAD)) / (2 * Math.PI)) * world;
    const x0 = Math.round(fx) - side / 2, y0 = Math.round(fy) - side / 2;
    const tiles = await fetchTiles({ ...mid, x0, y0, cols: side, rows: side });
    const metres = (40_075_017 * Math.cos(p.lat * RAD)) / (world * TILE_PX);
    const unit = 1 + e * NEAR.length + k;
    out[unit - 1] = { tex: texture(gl, unit, paint(tiles, side, metres, relief, p.lat), false), rect: [x0 / world, y0 / world, side / world, 0], at: clock() };
  }).map((job) => job.catch((e: unknown) => console.warn(`flight: ${String(e)}`)))));
}

function draw(gl: WebGL2RenderingContext, p: WebGLProgram, v: FlightView, squares: readonly (Square | null)[], w: number, h: number): void {
  const at = (n: string): WebGLUniformLocation | null => gl.getUniformLocation(p, n), t = clock();
  const sl = Math.sin(v.lon * RAD), cl = Math.cos(v.lon * RAD), sp = Math.sin(v.lat * RAD), cp = Math.cos(v.lat * RAD);
  gl.viewport(0, 0, w, h);
  gl.useProgram(p);
  gl.uniform2f(at('uSize'), w, h);
  gl.uniform3f(at('uEye'), cp * cl * (1 + v.h), cp * sl * (1 + v.h), sp * (1 + v.h));
  gl.uniform3f(at('uEast'), -sl, cl, 0);
  gl.uniform3f(at('uNorth'), -sp * cl, -sp * sl, cp);
  gl.uniform3f(at('uDown'), -cp * cl, -cp * sl, -sp);
  gl.uniform1f(at('uH'), v.h);
  gl.uniform1f(at('uT'), t);
  ['uEarth', 'uNear0', 'uNear1', 'uNear2', 'uNear3'].forEach((n, k) => gl.uniform1i(at(n), k));
  gl.uniform4fv(at('uRect'), squares.flatMap((s) => s ? [s.rect[0], s.rect[1], s.rect[2], Math.min(1, (t - s.at) / 0.6)] : [0, 0, 1, 0]));
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

async function run(s: FlightStart): Promise<void> {
  const gl = s.canvas.getContext('webgl2', { alpha: false, antialias: false }), way = newFlight(s.from, s.to);
  const squares: (Square | null)[] = [null, null, null, null];
  t0 = performance.now();
  const p = gl && program(gl);
  if (gl) {
    for (let k = 1; k < 5; k++) texture(gl, k, new ImageData(1, 1), false);
    void loadSquares(gl, [s.from, s.to], squares);
    try {
      texture(gl, 0, await createImageBitmap(await (await fetch(s.earth)).blob()), true);
    } catch (e) { console.warn(`flight: ${String(e)}`); }
    t0 += Math.max(0, clock() * 1000 - 50); // the way starts with the first picture
    for (const q of squares) if (q) q.at = -1;
  }
  let first = true, t = 0, last = clock(), slowS = 0;
  const frame = (): void => {
    const now = clock(), dt = Math.min(0.1, now - last), low = flightAt(way, t, null).h < 0.16;
    const blurred = low && !squares[t < way.cross ? 0 : 2] && slowS < SLOW.upToS;
    last = now;
    if (blurred) slowS += dt;
    t += blurred ? dt * SLOW.pace : dt;
    if (ready) readyAt ??= t;
    const v = flightAt(way, t, readyAt);
    if (gl && p) draw(gl, p, v, squares, s.w, s.h);
    if (first) { first = false; scope.postMessage('drawn'); }
    if (v.done) scope.postMessage('there'); else requestAnimationFrame(frame);
  };
  frame();
}

scope.onmessage = (e): void => {
  const m = e.data as FlightStart | 'ready';
  if (m === 'ready') ready = true; else void run(m);
};
