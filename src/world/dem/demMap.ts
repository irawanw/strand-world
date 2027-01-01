/* demMap.ts - the DEM (TERRAIN_GUIDE section 7): the loader and sampler of the
 * baked REAL elevation window (Isafjordurdjup, 16 km, 15.625 m).
 *
 * Purpose: turn the SDEM file `tools/bake_dem.mjs` writes into one pure object
 * the height field can mix into its macro term, and answer the three questions
 * the field needs: "how high is the real ground here, in cut C?", "how much of
 * this point is still the window rather than procedural country?", and "how deep
 * is the water here?".
 *
 * Inputs: the file bytes (the main thread fetches; tests use `readFile` - no
 * fetch in here, so `src/world` stays pure data and runs in Node), plus
 * config/dem.DEM_V1. Outputs: `DemMap` (`sampleM` metres ASL, `depthM` metres of
 * water, `weight` 0..1, `outsideM` metres).
 *
 * Binary layout (mirrored by tools/bake_dem.mjs writeDem, version 2):
 *   64-byte little-endian header: 'SDEM' | u16 version | u16 headerLen |
 *   u32 n | u32 spanM | u32 sourceId | u32 flags | i32 seaLevelM | f64 lon |
 *   f64 lat | f32 cellM | f32 seamBefore | f32 seamAfter | u32 mmPerUnit | 4 B spare;
 *   then Int16[n*n] heights in 1/mmPerUnit metres (v2: DECIMETRES), row-major from
 *   the NORTH-WEST texel. Version 1 stored whole metres and the survey does have
 *   sub-metre data (its terrarium B channel is a uniform 0..255), so quantising at
 *   load put a straight 1 m riser on every gentle slope - the splat mask painted a
 *   line along each of them. The reader converts to Float32 METRES once, at decode;
 *   everything downstream of `decodeDem` is metres, one unit, no scaling.
 * Axes: +X east, +Z south, texel (0,0) is the north-west corner, and texel i
 * covers x = -halfM + (i + 0.5) * cellM - the same centre convention as
 * world/macro/macroMap.ts, so a grid index is one subtract and one divide.
 *
 * THE SEA IS NOT IN THE FILE. The bake clamps every sub-sea texel to the coast
 * (that is what removes AWS's blocky offshore squares), so offshore the grid is
 * exactly `seaLevelM` and depth has to be rebuilt: `depthM` comes from a
 * distance-to-coast transform of level 0 (a 3x3 chamfer pass, integer, so the
 * browser, the worker and vitest derive identical numbers) shaped by
 * `1 - exp(-d / seaRampM)` up to `seaFloorDepthM`. Without it every fjord would
 * render as a salt pan: the water shader tints by depth, and a 0 m floor is 0
 * tint.
 *
 * The R2 cut filter for real data is a WIDER KERNEL, not fewer octaves: level 0
 * is the file, and every further level is a 2x2 box average of the one before.
 * Level k has cell 2^k * cellM and carries wavelengths >= ~2 cells, so
 * `cutLevels` [0,0,1] low-passes at roughly 31 / 31 / 62 m (12-30: gullies stay on far hills) under
 * vertex steps of 2-5 m (mid) and 5 m up (low) - the job the noise cuts do, from real
 * data. Levels are derived at load (about 0.35 M texels of integer work) instead
 * of stored, so the file stays one grid with one sha256 and level 0 is the only
 * authority. The coastline itself is ALWAYS read from level 0, in every cut: a
 * cut-dependent shore would move the waterline between channels, which is the
 * /R2 break in a new costume.
 *
 * Invariants: sampling is a pure function of (bytes, x, z, cut); indices are
 * CLAMPED to the grid, so outside the window `sampleM` holds the nearest edge
 * value and `weight` decides how long that edge stands before the procedural
 * macro takes over - the pair keeps the border crack-free without a wall; the sea
 * is the grid's own `seaLevelM` (0 here), the same world Y as
 * WATER_V1.seaLevelM.
 *
 * How to change safely: the layout lives in two places only (writeDem in the
 * tool, the read below). Bump `version` in the tool, accept the new number here,
 * bump WORLD_VERSION - the landforms move. Adding a level costs memory, not
 * correctness; `cutLevels` must stay ascending (config/dem.ts). */
import { clamp, smoothstep } from '../../core/math';
import type { PlaceLand } from '../earth/cover';
import { bilinear, sampleFloat } from './gridSample';
import { deepenGullies } from './deepenGullies';
import { GULLY_DEEPEN_V1, type GullyDeepenTuning } from '../../config/ground/erosion';
import { shallowFloor, shoreHeight, type ShoreCtx } from './shoreBand';
import { CUT_FULL, type HeightCut } from '../height/cuts';
import { DEM_V1, type DemTuning } from '../../config/dem';
import { buildMipLevels, seaDepthCm } from './demDerive';
import { buildDrainage, buildGullyWeight } from './drainage';

/** File magic at byte 0. */
export const DEM_MAGIC = 'SDEM';
/** Fixed header size of every SDEM version 2 file. */
export const DEM_HEADER_BYTES = 64;
/** The one header version this reader accepts. */
export const DEM_VERSION = 2;
/** Stored units per metre of the shipped files (u32 `mmPerUnit` at byte 56 = 100). */
export const DEM_UNITS_PER_M = 10;

/** The decoded header, for the debug panel and the loader log line. */
export interface DemHeader {
  version: number;
  /** Texels per side of level 0. */
  n: number;
  /** Ground extent of the window, metres. */
  spanM: number;
  /** tools/bake_dem.mjs source id (2 = Mapterhorn terrarium WebP). */
  sourceId: number;
  /** Bit 1 = the sea floor was clamped to the coast. */
  flags: number;
  /** World Y of the sea in this grid, metres. */
  seaLevelM: number;
  lon: number;
  lat: number;
  /** Level-0 cell, metres. */
  cellM: number;
  /** Worst straight data seam found before / after levelling. */
  seamBefore: number;
  seamAfter: number;
  /** Stored units per metre: 10, or 5 where the window's relief passes 3.2 km. */
  unitsPerM: number;
  /** Metres this window was lowered by (world/earth/place.ts): real height = height + baseM. */
  baseM: number;
}

/** One loaded elevation window. Immutable after decode. */
export interface DemMap {
  /** Centre of the fine window, frame metres (world/earth/groundWindow.ts); absent = 0, 0 for good. */
  readonly at?: { readonly cx: number; readonly cz: number; readonly cut?: { readonly x: number; readonly z: number; readonly half: number } };
  readonly header: DemHeader;
  /** What the place says about its land (world/earth/cover.ts); absent = the home country's rules. */
  readonly land?: PlaceLand;
  /** Texels per side of level 0. */
  readonly n: number;
  /** Half the ground span: the window covers [-halfM, +halfM] in x and z. */
  readonly halfM: number;
  /** Level-0 cell, metres. */
  readonly cellM: number;
  /** The decoded level-0 grid, metres, row-major from the north-west texel, texel
   * centres at -halfM + (i + 0.5) * cellM. The CP1.8 horizon bake uploads this
   * straight to a float texture; nothing else should read it (sampleM is the API). */
  readonly level0M: Float32Array;
  /** Derived levels available, so `cutLevels` entries are all below this. */
  readonly levels: number;
  /** Fraction of the window strictly ABOVE the sea level, for the loader line:
   * the review gate wants a fjord, not a field with a puddle. "Strictly",
   * because the source writes the ocean as exactly `seaLevelM` (see seaDepthCm). */
  readonly landFraction: number;
  /** Metres above sea level at world (x, z) in one R2 cut: the Catmull-Rom
   * bicubic of that cut's level (config `cutLevels`), clamp-to-edge, with the
   * rebuilt sea floor below `seaLevelM`. CUT_FULL is the finest level and
   * therefore the surface the player walks on. */
  sampleM(x: number, z: number, cut?: HeightCut): number;
  /** Metres of water at (x, z): 0 on land, positive below the sea level. */
  depthM(x: number, z: number): number;
  /** Metres outside the window square (0 inside): the Chebyshev distance to the
   * nearest edge, so a corner is one number, not two. */
  outsideM(x: number, z: number): number;
  /** How much of this point is the real window: 1 inside, 0 at or beyond
   * `outerBlendM` metres outside, smoothstep in between. */
  weight(x: number, z: number, outerBlendM?: number): number;
  /** Drainage-line strength 0..1 at (x, z) (world/dem/drainage.ts): 0 on spurs and
   * the sea, 1 on a valley stream; bilinear, clamp-to-edge. The field is derived on
   * the FIRST call (~0.25 s, 4 MB), so a decoder that never asks never pays. */
  drainageAt(x: number, z: number): number;
  /** The gully-carve weight 0..1 (drainage x the survey-slope gate, world/dem/
   * drainage.ts buildGullyWeight): what world/height/height.ts lowers the surface by.
   * Lazy like `drainageAt`. */
  gullyAt(x: number, z: number): number;
}

/** What the app carries from the fetch to every consumer: the raw file, handed
 * to each worker ONCE as the `dem:set` bootstrap (workers/demChannel.ts) instead
 * of a 2 MB clone per task, and the decoded map for the main thread. */
export interface DemSource {
  /** What a worker is sent: the packed ground, as a Blob once it can slide (a cheap handle to post). */
  readonly bytes: ArrayBuffer | Blob;
  readonly map: DemMap;
  /** Decode time in ms, for the loader line and the shot log. */
  readonly ms: number;
  /** Called each time the ground window has moved (world/earth/liveGround.ts); absent = it never does. */
  onSlide?(sink: (bytes: Blob) => void): () => void;
  /** Settles when the window is finished to its border: whoever places things once waits for it. */
  whole?(): Promise<void>;
}

/** One line for the console, the info panel and the shot log: which window, how
 * fine, how much of it is land (the agreed gate reads exactly this). */
export function describeDem(src: DemSource): string {
  const land = (src.map.landFraction * 100).toFixed(0);
  return (
    `${DEM_V1.window} n${src.map.n} cell ${src.map.cellM.toFixed(1)} m ` +
    `land ${land}% in ${src.ms.toFixed(0)} ms`
  );
}

/** Read the 64-byte header. Throws on a file this build cannot sample - the
 * alternative (silently sampling garbage) would put the player under the sea. */
export function decodeDemHeader(bytes: ArrayBuffer | ArrayBufferView): DemHeader {
  const view = asDataView(bytes);
  if (view.byteLength < DEM_HEADER_BYTES)
    throw new Error(`dem: ${view.byteLength} B, too short`);
  for (let i = 0; i < 4; i++) {
    if (view.getUint8(i) !== DEM_MAGIC.charCodeAt(i))
      throw new Error('dem: not an SDEM grid');
  }
  const version = view.getUint16(4, true);
  if (version !== DEM_VERSION)
    throw new Error(`dem: header version ${version} unsupported`);
  const headerLen = view.getUint16(6, true);
  const n = view.getUint32(8, true);
  const spanM = view.getUint32(12, true);
  const cellM = view.getFloat32(44, true);
  const mmPerUnit = view.getUint32(56, true);
  if (mmPerUnit !== 100 && mmPerUnit !== 200) throw new Error(`dem: unit ${mmPerUnit} mm/texel unsupported`);
  if (view.byteLength < headerLen + n * n * 2) {
    throw new Error(`dem: truncated payload (${view.byteLength} B for ${n}^2 texels)`);
  }
  return {
    version,
    n,
    spanM,
    sourceId: view.getUint32(16, true),
    flags: view.getUint32(20, true),
    seaLevelM: view.getInt32(24, true),
    lon: view.getFloat64(28, true),
    lat: view.getFloat64(36, true),
    cellM,
    seamBefore: view.getFloat32(48, true),
    seamAfter: view.getFloat32(52, true),
    unitsPerM: 1000 / mmPerUnit,
    baseM: view.getFloat32(60, true),
  };
}

/** Trailer tag after the int16 payload: the derived drainage + gully grids. */
const DRAIN_TAG = 'DRN1';
const Q16 = 65535;

function payloadEnd(n: number): number {
  return DEM_HEADER_BYTES + n * n * 2;
}

/** The grids a trailer carries, or null when the bytes have none (the raw file,
 * a test fixture). Read through the DataView: the trailer offset need not be even
 * relative to the buffer, and the bytes may be a view of a bigger one. */
function readDrainageTrailer(view: DataView, n: number): { drain: Float32Array; gully: Float32Array } | null {
  const at = payloadEnd(n);
  const N = n * n;
  if (view.byteLength < at + 4 + N * 4) return null;
  for (let i = 0; i < 4; i++) if (view.getUint8(at + i) !== DRAIN_TAG.charCodeAt(i)) return null;
  const drain = new Float32Array(N);
  const gully = new Float32Array(N);
  const b = at + 4;
  for (let i = 0; i < N; i++) {
    drain[i] = view.getUint16(b + i * 2, true) / Q16;
    gully[i] = view.getUint16(b + N * 2 + i * 2, true) / Q16;
  }
  return { drain, gully };
}

/** Tag after the payload of a file whose gullies tools/bake_dem_gullies.mjs already cut. */
const GULLY_TAG = 'GUL1';

function hasGullyTag(view: DataView, n: number): boolean {
  const at = payloadEnd(n);
  if (view.byteLength < at + 4) return false;
  for (let i = 0; i < 4; i++) if (view.getUint8(at + i) !== GULLY_TAG.charCodeAt(i)) return false;
  return true;
}

/** The survey with its own gullies cut deeper (deepenGullies.ts), marked GUL1. ~1.1 s, so
 * the deploy bakes it; a raw file (dev server) is cut at load by prepareDem instead. */
export function bakeGullies(bytes: ArrayBuffer, g: GullyDeepenTuning = GULLY_DEEPEN_V1): ArrayBuffer {
  const { n, cellM, seaLevelM, unitsPerM } = decodeDemHeader(bytes);
  const src = asDataView(bytes);
  if (!g.on || hasGullyTag(src, n) || readDrainageTrailer(src, n)) return bytes;
  const end = payloadEnd(n);
  const out = new Uint8Array(end + 4);
  out.set(new Uint8Array(bytes, 0, end));
  const view = new DataView(out.buffer);
  const raw = new Float32Array(n * n);
  for (let i = 0; i < raw.length; i++) raw[i] = src.getInt16(DEM_HEADER_BYTES + i * 2, true) / unitsPerM;
  const h = deepenGullies(raw, n, cellM, seaLevelM, g);
  for (let i = 0; i < raw.length; i++) view.setInt16(DEM_HEADER_BYTES + i * 2, Math.round(h[i]! * unitsPerM), true);
  for (let i = 0; i < 4; i++) view.setUint8(end + i, GULLY_TAG.charCodeAt(i));
  return out.buffer;
}

/** The app's one load step: gullies (already in a deployed file), then the derived
 * grids. Everything downstream decodes these bytes, so the main thread and every worker
 * stand on the same ground. */
export function prepareDem(bytes: ArrayBuffer): ArrayBuffer {
  return appendDrainage(bakeGullies(bytes));
}

/** Build the drainage + gully grids ONCE and return the file's bytes with them
 * appended (tag DRN1, then n^2 uint16 drainage, then n^2 uint16 gully, 1/65535).
 * app/loadDem.ts calls it on the fetched file, so the main thread and every
 * worker (they all get these bytes, workers/demChannel.ts) decode the same
 * quantised grids instead of each spending the ~0.2-0.5 s build: identical values
 * everywhere, which the seams need. Built with `t` = DEM_V1; a decoder with other
 * tuning still reads the trailer, so tests that vary `drainage` must pass the raw
 * file. Bytes that already carry a trailer are returned unchanged. */
export function appendDrainage(bytes: ArrayBuffer, t: DemTuning = DEM_V1): ArrayBuffer {
  const header = decodeDemHeader(bytes);
  const view = asDataView(bytes);
  const n = header.n;
  if (readDrainageTrailer(view, n)) return bytes;
  const N = n * n;
  const level0 = new Float32Array(N);
  for (let i = 0; i < N; i++) level0[i] = view.getInt16(DEM_HEADER_BYTES + i * 2, true) / header.unitsPerM;
  const drain = buildDrainage(level0, n, header.seaLevelM, t.drainage);
  const gully = buildGullyWeight(drain, level0, n, header.cellM, header.seaLevelM, t.drainage);
  const end = payloadEnd(n);
  const out = new Uint8Array(end + 4 + N * 4);
  out.set(new Uint8Array(bytes, 0, end));
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) ov.setUint8(end + i, DRAIN_TAG.charCodeAt(i));
  const b = end + 4;
  for (let i = 0; i < N; i++) {
    ov.setUint16(b + i * 2, Math.round(drain[i]! * Q16), true);
    ov.setUint16(b + N * 2 + i * 2, Math.round(gully[i]! * Q16), true);
  }
  return out.buffer;
}

/** Decode the grid and derive everything the sampler needs: the cut levels and
 * the sea-depth field. `bytes` may be a transferred buffer or a view of a larger
 * one, so the payload is read through the DataView (an Int16Array view would need
 * an even byteOffset, which a slice of a bigger buffer does not guarantee) and
 * converted from decimetres to Float32 metres exactly once, here. */
export const decodeDem = (bytes: ArrayBuffer | ArrayBufferView, t: DemTuning = DEM_V1): DemMap => demOf(demParts(bytes, t), t);

/** Everything decoding computes: plain arrays, so a worker does the work and hands them over. */
export interface DemParts {
  readonly header: DemHeader;
  readonly grids: Float32Array[];
  readonly side: number[];
  readonly invCell: number[];
  readonly depthCm: Int16Array;
  readonly shore: Float32Array;
  readonly land: number;
  readonly drain: Float32Array | null;
  readonly gully: Float32Array | null;
}

export function demParts(bytes: ArrayBuffer | ArrayBufferView, t: DemTuning = DEM_V1): DemParts {
  const header = decodeDemHeader(bytes);
  const view = asDataView(bytes); // starts at the payload's own offset
  const n = header.n, sea = header.seaLevelM;
  const level0 = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) level0[i] = view.getInt16(DEM_HEADER_BYTES + i * 2, true) / header.unitsPerM;
  let land = 0;
  for (let i = 0; i < n * n; i++) if (level0[i]! > sea) land++;
  // drainage + gully: from the load-time trailer when the bytes carry one, else built on first use
  const pre = readDrainageTrailer(view, n), { grids, side, invCell } = buildMipLevels(n, level0, header.cellM, t);
  return {
    header, grids, side, invCell, land,
    depthCm: seaDepthCm(level0, sea, header.cellM, t),
    // The shore field: the stored grid with the ocean floored (see `shallowFloor`), read with a
    // bilinear tap only where the waterline is.
    shore: shallowFloor(level0, sea, t.shoreOceanFloorM),
    drain: pre?.drain ?? null, gully: pre?.gully ?? null
  };
}

/** The readers over decoded parts; costs nothing until a sample is asked for. */
export function demOf(parts: DemParts, t: DemTuning = DEM_V1): DemMap {
  const { header, grids, side, invCell, depthCm, shore, land } = parts, level0 = grids[0]!;
  const n = header.n, sea = header.seaLevelM, halfM = header.spanM / 2;
  const outsideM = (x: number, z: number) =>
    Math.max(Math.abs(x) - halfM, Math.abs(z) - halfM, 0);
  const shoreCtx: ShoreCtx = { t, sea, depthCm, n, halfM, cellM: header.cellM };
  let { drain, gully } = parts;

  return {
    header,
    n,
    halfM,
    cellM: header.cellM,
    levels: grids.length,
    landFraction: land / (n * n),
    sampleM: (x, z, cut: HeightCut = CUT_FULL) => {
      const k = t.cutLevels[cut] ?? 0;
      const fine = bicubic(grids[0]!, side[0]!, invCell[0]!, halfM, x, z);
      const base = k === 0 ? fine : bicubic(grids[k]!, side[k]!, invCell[k]!, halfM, x, z);
      const sh = sampleFloat(shore, n, header.cellM, halfM, x, z);
      const d = Math.abs(sh - sea);
      if (d < t.shoreTopM) return shoreHeight(x, z, sh, d, base, shoreCtx);
      if (fine <= sea) return sea - bilinear(depthCm, n, halfM, header.cellM, x, z) / 100;
      return base;
    },
    level0M: level0,
    depthM: (x, z) => bilinear(depthCm, n, halfM, header.cellM, x, z) / 100,
    drainageAt: (x, z) => {
      drain ??= buildDrainage(level0, n, sea, t.drainage);
      return sampleFloat(drain, n, header.cellM, halfM, x, z);
    },
    gullyAt: (x, z) => {
      if (!gully) {
        drain ??= buildDrainage(level0, n, sea, t.drainage);
        gully = buildGullyWeight(drain, level0, n, header.cellM, header.seaLevelM, t.drainage);
      }
      return sampleFloat(gully, n, header.cellM, halfM, x, z);
    },
    outsideM,
    weight: (x, z, outerBlendM = t.outerBlendM) =>
      outerBlendM <= 0
        ? outsideM(x, z) <= 0
          ? 1
          : 0
        : 1 - smoothstep(0, outerBlendM, outsideM(x, z))
  };
}

/** Catmull-Rom bicubic of a metre grid at world (x, z). `u` is the X axis (fast
 * index) and `v` the Z axis (slow index): the payload is row-major from the
 * north-west texel with +Z south, and texel centres sit at -halfM + (i + 0.5) c. */
function bicubic(
  g: Float32Array,
  n: number,
  invCell: number,
  halfM: number,
  x: number,
  z: number,
): number {
  const u = (x + halfM) * invCell - 0.5;
  const v = (z + halfM) * invCell - 0.5;
  const ix = Math.floor(u);
  const iz = Math.floor(v);
  const fu = u - ix;
  const fv = v - iz;
  const x0 = crWeight(fu, -1);
  const x1 = crWeight(fu, 0);
  const x2 = crWeight(fu, 1);
  const x3 = crWeight(fu, 2);
  const z0 = crWeight(fv, -1);
  const z1 = crWeight(fv, 0);
  const z2 = crWeight(fv, 1);
  const z3 = crWeight(fv, 2);
  const last = n - 1;
  let sum = 0;
  for (let p = 0; p < 4; p++) {
    const wz = p === 0 ? z0 : p === 1 ? z1 : p === 2 ? z2 : z3;
    if (wz === 0) continue;
    const row = clamp(iz + p - 1, 0, last) * n;
    let line = 0;
    for (let q = 0; q < 4; q++) {
      const wx = q === 0 ? x0 : q === 1 ? x1 : q === 2 ? x2 : x3;
      if (wx === 0) continue;
      line += wx * g[row + clamp(ix + q - 1, 0, last)]!;
    }
    sum += wz * line;
  }
  return sum;
}

/** Uniform Catmull-Rom basis, tap m in {-1,0,1,2} at fraction f in [0,1). */
function crWeight(f: number, m: number): number {
  const f2 = f * f;
  const f3 = f2 * f;
  switch (m) {
    case -1:
      return -0.5 * f3 + f2 - 0.5 * f;
    case 0:
      return 1.5 * f3 - 2.5 * f2 + 1;
    case 1:
      return -1.5 * f3 + 2 * f2 + 0.5 * f;
    default:
      return 0.5 * f3 - 0.5 * f2;
  }
}

function asDataView(bytes: ArrayBuffer | ArrayBufferView): DataView {
  return ArrayBuffer.isView(bytes)
    ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new DataView(bytes);
}
