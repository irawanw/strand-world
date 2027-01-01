/* groundWindow.ts - the ground around the player: a fine survey inside a wide one, both able to slide.
 * Purpose: the engine reads one DemMap; this builds it from elevation tiles for any centre and packs it
 *   into ONE buffer, so a slide is one message to every worker.
 * Inputs: anchor, centre, tiles. Outputs: FINE/WIDE specs, buildFine, buildWide, packGround (bytes),
 *   splitGround, groundParts/groundOf (bytes -> arrays -> DemMap in frame
 *   coordinates; the arrays may cross threads), fineCovers, centreFor (when to slide).
 * Buffer: fine SDEM + its drainage trailer | wide SDEM or nothing | land cover or nothing | footer 'WIN1', wide
 *   bytes (u32), fine and wide centre (4 x f64). 'WIN2' ends with cover bytes, band scale, gully bytes and the square whose
 *   gullies are cut (6 x f64; half 0 = all) more; the gullies (rills.ts) follow the cover.
 *   A buffer without a footer is a plain SDEM file at centre 0.
 * Invariants: two windows give the same height where both cover the ground (fine: groundWindow.test.ts):
 *   everything is computed on the frame's own texel lattice with MARGIN texels to spare. Past the fine
 *   window the wide one takes over across EDGE_M metres; past the wide one its border value stands.
 * How to change safely: centres must be multiples of 4 fine texels, or the blurred levels of two windows
 *   average different texels and the ground would shiver on a slide. */
import { DEM_V1 } from '../../config/dem';
import { EROSION_V1, GULLY_DEEPEN_V1, type RillTuning } from '../../config/ground/erosion';
import { smoothstep } from '../../core/math';
import { CUT_LOW } from '../height/cuts';
import { deepenGullies } from '../dem/deepenGullies';
import { DEM_HEADER_BYTES, demOf, demParts, type DemMap, type DemParts } from '../dem/demMap';
import { buildDrainage, buildGullyWeight } from '../dem/drainage';
import { LAND_GRID, landOf, type LandParts, type PlaceLand } from './cover';
import { lower } from './lowland';
import { cutRills, firstSquare, hollowOf, RILL_GRID, type RillCut, rillsOf, type Square } from './rills';
import { type GeoPoint, type GridSpec, resample, type TileRange, type Tiles } from './place';

type Field = (x: number, z: number) => number;
/** `cut`: only this square has its gullies yet (absent = all of the window). */
export interface Centre { readonly cx: number; readonly cz: number; readonly cut?: Square }

/** Fine: 16 km at 15.6 m. Wide: 64 km at 62.5 m. */
export const FINE = { n: 1024, cellM: 15.625, zoom: 12 } as const;
export const WIDE = { n: 1024, cellM: 62.5, zoom: 10 } as const;
/** Extra texels computed around the fine window, then cut off: gullies and streams start outside it. */
const MARGIN = 96;
/** Width of the hand-over at the fine window's border, metres. */
const EDGE_M = 500;
/** Slide lattice, and how far the player may be from the centre before the next slide starts, metres. */
const STEP = { fineM: 2000, fineFromM: 1300, wideM: 8000, wideFromM: 5000 };

/** False when a journey lies between two windows: app/travel.ts lays places 48 km apart in the frame, a walk slides by STEP. */
export const sameLand = (a: Centre, b: Centre): boolean => Math.hypot(a.cx - b.cx, a.cz - b.cz) < 24_000;

export const fineGrid = (c: Centre): GridSpec => ({ ...FINE, ...c, n: FINE.n + 2 * MARGIN });
export const wideGrid = (c: Centre): GridSpec => ({ ...WIDE, ...c });

/** The centre a window should have for a player at (x, z); `now` itself while it is near enough. */
export function centreFor(now: Centre, x: number, z: number, wide: boolean): Centre {
  const step = wide ? STEP.wideM : STEP.fineM, from = wide ? STEP.wideFromM : STEP.fineFromM;
  if (Math.max(Math.abs(x - now.cx), Math.abs(z - now.cz)) <= from) return now;
  return { cx: Math.round(x / step) * step, cz: Math.round(z / step) * step };
}

function header(v: DataView, p: GeoPoint, n: number, cellM: number, mmPerUnit: number, baseM: number): void {
  for (let i = 0; i < 4; i++) v.setUint8(i, 'SDEM'.charCodeAt(i));
  v.setUint16(4, 2, true); v.setUint16(6, DEM_HEADER_BYTES, true);
  v.setUint32(8, n, true); v.setUint32(12, n * cellM, true);
  v.setUint32(16, 2, true); v.setUint32(20, 1, true); // Mapterhorn; the sea floor is clamped
  v.setFloat64(28, p.lon, true); v.setFloat64(36, p.lat, true);
  v.setFloat32(44, cellM, true); v.setUint32(56, mmPerUnit, true); v.setFloat32(60, baseM, true);
}

/** Heights the game uses, in place, and the store unit their top needs (int16 decimetres end at 3276 m). */
function lowered(h: Float32Array, g: GridSpec, base: Field): number {
  let top = 0;
  for (let j = 0; j < g.n; j++) for (let i = 0; i < g.n; i++) {
    const k = j * g.n + i;
    h[k] = lower(h[k]!, base(g.cx + (i + 0.5 - g.n / 2) * g.cellM, g.cz + (j + 0.5 - g.n / 2) * g.cellM));
    if (h[k]! > top) top = h[k]!;
  }
  return top > 3200 ? 200 : 100;
}

/** The gullies of a window cut before, on the same journey. */
export interface CutGround { readonly at: Centre; readonly rills: RillCut }

/** `first`: a place to start at; only the gullies round it are cut, so the player can land there early. */
export function buildFine(p: GeoPoint, c: Centre, r: TileRange, tiles: Tiles, base: Field,
  rills?: RillTuning, had?: CutGround | null, first?: { x: number; z: number }): { fine: ArrayBuffer; rills: RillCut | null; at: Centre } {
  const g = fineGrid(c), m = g.n, n = FINE.n, h = resample(p, g, r, tiles), mm = lowered(h, g, base), u = 1000 / mm;
  const store = (a: Float32Array): Float32Array => a.map((x) => Math.round(x * u) / u);
  const texel = (centre: number): number => centre / g.cellM - MARGIN;
  // where rills are laid, the small branches are theirs to draw
  const branches = rills ? { ...EROSION_V1, on: false } : EROSION_V1;
  const cut = GULLY_DEEPEN_V1.on ? store(deepenGullies(store(h), m, g.cellM, 0, GULLY_DEEPEN_V1, branches, texel(c.cx), texel(c.cz))) : store(h);
  const drain = buildDrainage(cut, m, 0, DEM_V1.drainage), gully = buildGullyWeight(drain, cut, m, g.cellM, 0, DEM_V1.drainage);
  const end = DEM_HEADER_BYTES + n * n * 2, out = new ArrayBuffer(end + 4 + n * n * 4), v = new DataView(out);
  header(v, p, n, g.cellM, mm, base(c.cx, c.cz));
  for (let i = 0; i < 4; i++) v.setUint8(end + i, 'DRN1'.charCodeAt(i));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, s = (j + MARGIN) * m + i + MARGIN;
    v.setInt16(DEM_HEADER_BYTES + k * 2, Math.round(cut[s]! * u), true);
    v.setUint16(end + 4 + k * 2, Math.round(drain[s]! * 65535), true);
    v.setUint16(end + 4 + (n * n + k) * 2, Math.round(gully[s]! * 65535), true);
  }
  if (!rills) return { fine: out, rills: null, at: c };
  const survey = { h, m, cellM: g.cellM, i0: texel(c.cx), j0: texel(c.cz), margin: MARGIN }, cells = (d: number): number => Math.round(d / RILL_GRID.cellM);
  const only = first ? firstSquare(first.x, first.z) : null, from = had?.at ?? c;
  const done = cutRills(survey, rills, had?.rills, cells(c.cx - from.cx), cells(c.cz - from.cz), only, c.cx, c.cz);
  return { fine: out, rills: done, at: only ? { cx: c.cx, cz: c.cz, cut: only } : c };
}

export function buildWide(p: GeoPoint, c: Centre, r: TileRange, tiles: Tiles, base: Field): ArrayBuffer {
  const g = wideGrid(c), h = resample(p, g, r, tiles), mm = lowered(h, g, base);
  const out = new ArrayBuffer(DEM_HEADER_BYTES + g.n * g.n * 2), v = new DataView(out);
  header(v, p, g.n, g.cellM, mm, base(c.cx, c.cz));
  for (let k = 0; k < h.length; k++) v.setInt16(DEM_HEADER_BYTES + k * 2, Math.round(h[k]! * 1000 / mm), true);
  return out;
}

/** The home country: no cover map, its own height bands. */
const HOME_LAND: LandParts = { bandScale: 1, cover: null, rills: null };
/** Drainage strength per metre of gully: shade, damp and bushes gather in the cuts. */
const RILL_BED = 0.14;
/** Tree cover in a gully's bed on open land, from a depth on. */
const GULLY_WOOD = { fromM: 0.9, perM: 0.12, most: 0.3 } as const;
const FOOT = { WIN1: 40, WIN2: 88 } as const;
export function packGround(fine: ArrayBuffer | Uint8Array, at: Centre, wide: ArrayBuffer | Uint8Array | null, wideAt: Centre,
  land: LandParts = HOME_LAND): ArrayBuffer {
  const w = wide?.byteLength ?? 0, c = land.cover?.length ?? 0, q = land.rills?.length ?? 0, kind = c || q || land.bandScale !== 1 ? 'WIN2' : 'WIN1';
  const out = new Uint8Array(fine.byteLength + w + c + q + FOOT[kind]);
  out.set(new Uint8Array(fine));
  if (wide) out.set(new Uint8Array(wide), fine.byteLength);
  if (land.cover) out.set(land.cover, fine.byteLength + w);
  if (land.rills) out.set(land.rills, fine.byteLength + w + c);
  const v = new DataView(out.buffer, fine.byteLength + w + c + q);
  for (let i = 0; i < 4; i++) v.setUint8(i, kind.charCodeAt(i));
  v.setUint32(4, w, true);
  [at.cx, at.cz, wideAt.cx, wideAt.cz].forEach((x, i) => v.setFloat64(8 + i * 8, x, true));
  if (kind === 'WIN2') [c, land.bandScale, q, at.cut?.x ?? 0, at.cut?.z ?? 0, at.cut?.half ?? 0].forEach((x, i) => v.setFloat64(40 + i * 8, x, true));
  return out.buffer;
}

interface Footer { readonly size: number; readonly wideBytes: number; readonly fine: Centre; readonly wide: Centre;
  readonly coverBytes: number; readonly bandScale: number; readonly rillBytes: number }
function footer(bytes: ArrayBuffer): Footer | null {
  for (const kind of ['WIN1', 'WIN2'] as const) {
    const size = FOOT[kind];
    if (bytes.byteLength < size + DEM_HEADER_BYTES) return null;
    const v = new DataView(bytes, bytes.byteLength - size), f = (i: number): number => v.getFloat64(8 + i * 8, true);
    if (![...kind].every((c, i) => v.getUint8(i) === c.charCodeAt(0))) continue;
    const cut = kind === 'WIN2' && f(9) > 0 ? { cut: { x: f(7), z: f(8), half: f(9) } } : {};
    return { size, wideBytes: v.getUint32(4, true), fine: { cx: f(0), cz: f(1), ...cut }, wide: { cx: f(2), cz: f(3) },
      coverBytes: kind === 'WIN2' ? f(4) : 0, bandScale: kind === 'WIN2' ? f(5) : 1, rillBytes: kind === 'WIN2' ? f(6) : 0 };
  }
  return null;
}

/** Fine and wide part of packed bytes; a plain SDEM file is a fine part at 0, 0. */
export function splitGround(bytes: ArrayBuffer): { fine: Uint8Array<ArrayBuffer>; wide: Uint8Array<ArrayBuffer> | null;
  at: Centre; wideAt: Centre; land: LandParts } {
  const foot = footer(bytes), o = { cx: 0, cz: 0 };
  if (!foot) return { fine: new Uint8Array(bytes), wide: null, at: o, wideAt: o, land: HOME_LAND };
  const rills = bytes.byteLength - foot.size - foot.rillBytes, cover = rills - foot.coverBytes, at = cover - foot.wideBytes;
  if (foot.coverBytes && foot.coverBytes !== LAND_GRID.n ** 2) throw new Error(`ground window: ${foot.coverBytes} cover cells`);
  if (foot.rillBytes && foot.rillBytes !== RILL_GRID.n ** 2) throw new Error(`ground window: ${foot.rillBytes} gully cells`);
  return { fine: new Uint8Array(bytes, 0, at), wide: foot.wideBytes ? new Uint8Array(bytes, at, foot.wideBytes) : null, at: foot.fine, wideAt: foot.wide,
    land: { bandScale: foot.bandScale, cover: foot.coverBytes ? new Uint8Array(bytes, cover, foot.coverBytes) : null,
      rills: foot.rillBytes ? new Uint8Array(bytes, rills, foot.rillBytes) : null } };
}

/** Decoded ground: plain arrays, made in a worker and moved to the page. */
export interface GroundParts { readonly fine: DemParts; readonly wide: DemParts | null; readonly at: Centre; readonly wideAt: Centre; readonly land: LandParts }
/** Far country needs no blurred levels: nothing near enough reads them. */
const WIDE_TUNING = { ...DEM_V1, levels: 1, cutLevels: [0, 0, 0] as const };

export function groundParts(bytes: ArrayBuffer): GroundParts {
  const g = splitGround(bytes);
  return { fine: demParts(g.fine), wide: g.wide ? demParts(g.wide, WIDE_TUNING) : null, at: g.at, wideAt: g.wideAt,
    land: { bandScale: g.land.bandScale, cover: g.land.cover?.slice() ?? null, rills: g.land.rills?.slice() ?? null } };
}
/** The arrays to move (not copy) with a postMessage. */
export const groundTransfer = (p: GroundParts): ArrayBuffer[] => [...[p.fine, p.wide].flatMap((d) => d
  ? [...d.grids, d.depthCm, d.shore, d.drain, d.gully].filter((a) => a !== null).map((a) => a.buffer as ArrayBuffer) : []),
...[p.land.cover, p.land.rills, p.land.picture].flatMap((a) => a ? [a.buffer as ArrayBuffer] : [])];

/** Grass on a rib dries out: as the savanna's paint (cover.ts), from this height above the ground round it, metres;
 * not under a forest (shares of trees). */
const RIB = { paint: 0.13, fromM: 0, fullM: 0.9, scrub: 0.3, forest: 0.6 } as const;
/** Open slopes carry their bushes and small woods in the gullies and dry grass on the ribs; bare ash carries none. */
function gullyLand(land: PlaceLand, { rills: cells, picture }: LandParts, bed: Field | null, cx: number, cz: number): PlaceLand {
  if (!bed || !cells) return land;
  return { ...land, rills: { cells, picture, cx, cz }, paintAt: (x, z) => {
    const p = land.paintAt(x, z);
    if (p < 0 || p >= RIB.paint) return p;
    const wood = smoothstep(RIB.scrub, RIB.forest, land.treesAt(x, z));
    return Math.max(p, RIB.paint * (1 - wood) * smoothstep(RIB.fromM, RIB.fullM, -bed(x - cx, z - cz)));
  }, treesAt: (x, z) => {
    const t = land.treesAt(x, z), d = t < 0 || t > 0.3 ? 0 : bed(x - cx, z - cz);
    if (d < GULLY_WOOD.fromM) return t;
    return Math.max(t, (1 - land.clearAt(x, z)) * Math.min(GULLY_WOOD.most, (d - GULLY_WOOD.fromM) * GULLY_WOOD.perM));
  } };
}
/** Readers over the parts, in frame coordinates. */
export function groundOf(p: GroundParts): DemMap {
  const survey = demOf(p.fine), rill = p.land.rills ? rillsOf(p.land.rills, 0, 0) : null, bed = p.land.rills ? hollowOf(p.land.rills) : null;
  const wide = p.wide ? demOf(p.wide, WIDE_TUNING) : null, { cx, cz } = p.at, w = p.wideAt;
  const land = gullyLand(landOf(p.land, cx, cz), p.land, bed, cx, cz);
  const fine: DemMap = rill && bed ? { ...survey,
    sampleM: (x, z, cut) => survey.sampleM(x, z, cut) - rill(x, z, cut === CUT_LOW),
    drainageAt: (x, z) => Math.min(1, survey.drainageAt(x, z) + Math.max(0, bed(x, z)) * RILL_BED) } : survey;
  /** 1 inside the fine window, 0 at its border. */
  const share = (x: number, z: number): number => {
    const d = fine.halfM - Math.max(Math.abs(x - cx), Math.abs(z - cz));
    return d >= EDGE_M ? 1 : d <= 0 ? 0 : smoothstep(0, EDGE_M, d);
  };
  if (!wide) return { ...fine, at: p.at, land,
    sampleM: (x, z, cut) => fine.sampleM(x - cx, z - cz, cut), depthM: (x, z) => fine.depthM(x - cx, z - cz),
    outsideM: (x, z) => fine.outsideM(x - cx, z - cz), weight: (x, z, b) => fine.weight(x - cx, z - cz, b),
    drainageAt: (x, z) => fine.drainageAt(x - cx, z - cz), gullyAt: (x, z) => fine.gullyAt(x - cx, z - cz) };
  return { ...fine, at: p.at, land,
    sampleM: (x, z, cut) => {
      const s = share(x, z);
      if (s >= 1) return fine.sampleM(x - cx, z - cz, cut);
      const far = wide.sampleM(x - w.cx, z - w.cz, cut);
      return s <= 0 ? far : far * (1 - s) + fine.sampleM(x - cx, z - cz, cut) * s;
    },
    depthM: (x, z) => (share(x, z) > 0.5 ? fine.depthM(x - cx, z - cz) : wide.depthM(x - w.cx, z - w.cz)),
    outsideM: () => 0,
    weight: () => 1,
    drainageAt: (x, z) => { const s = share(x, z); return s <= 0 ? 0 : s * fine.drainageAt(x - cx, z - cz); },
    gullyAt: (x, z) => { const s = share(x, z); return s <= 0 ? 0 : s * fine.gullyAt(x - cx, z - cz); } };
}
/** Packed bytes (or a plain SDEM file) -> the ground. */
export const decodeGround = (bytes: ArrayBuffer): DemMap => groundOf(groundParts(bytes));

/** True when a square of the frame lies wholly where the fine window at `c` rules alone and its gullies are cut. */
export function fineCovers(c: Centre, x: number, z: number, size: number): boolean {
  const within = (mx: number, mz: number, r: number): boolean => x - mx >= -r && x + size - mx <= r && z - mz >= -r && z + size - mz <= r;
  return within(c.cx, c.cz, (FINE.n * FINE.cellM) / 2 - EDGE_M) && (!c.cut || within(c.cut.x, c.cut.z, c.cut.half - EDGE_M));
}
