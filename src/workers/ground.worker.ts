/* ground.worker.ts - builds and decodes every ground window, away from the page.
 * Purpose: the first window and each slide: tiles -> heights, gullies, streams -> packed bytes + arrays.
 * Inputs: GroundAsk { id, anchor, fine, wide, bytes?, first? } (bytes = a baked window to open instead of tiles; first = where
 *   the player lands: gullies are cut there only, the same window asked again brings the rest).
 *   FarAsk { id, anchor, wide } = the gullies of the far country; SunAsk { id, sun } = the sun has moved: only the shade of the hills again.
 * Outputs: GroundReply { id, blob, parts } or { id, error }; the arrays are moved, not copied.
 * Invariants: one ask at a time per id order; the wide window is kept and rebuilt only when its centre moves.
 * How to change safely: heights must stay a function of position (groundWindow.ts), or a slide shows. */
import { decodeDemHeader, prepareDem } from '../world/dem/demMap';
import { cutFar, farGrid, type FarCut } from '../world/earth/farRills';
import { runOut } from '../world/earth/rills';
import { rillPicture, type Sun } from '../world/earth/sunShade';
import { buildFine, buildWide, fineGrid, groundParts, groundTransfer, packGround, splitGround, wideGrid, FINE, WIDE,
  type Centre, type CutGround, type GroundParts } from '../world/earth/groundWindow';
import { lowlandField, lowlandGrid, lowlandTiles } from '../world/earth/lowland';
import { bandScaleFor } from '../world/earth/climate';
import { resample, tilesFor, type GeoPoint } from '../world/earth/place';
import { habitatAt } from '../config/habitat/regions';
import { coverFor } from './coverFile';
import { fetchTiles } from './groundTiles';

export interface GroundAsk { id: number; anchor: GeoPoint; fine: Centre; wide: Centre; bytes?: ArrayBuffer; first?: { x: number; z: number }; sun: Sun }
export interface SunAsk { id: number; only: 'sun'; sun: Sun }
/** The gullies of the far country round `wide`, for a journey's anchor. */
export interface FarAsk { id: number; only: 'far'; anchor: GeoPoint; wide: Centre; sun: Sun }
export interface GroundReply { id: number; picture?: Uint8Array | undefined; far?: Uint8Array | undefined;
  blob?: Blob; parts?: GroundParts; error?: string; ms?: number }

const same = (a: Centre, b: Centre): boolean => a.cx === b.cx && a.cz === b.cz;
let wide: { at: Centre; bytes: ArrayBuffer | Uint8Array } | null = null;
let low: { at: Centre; of: (x: number, z: number) => number } | null = null;

/** The gullies of the last window: the next one cuts only the ground it adds. */
let cutGround: CutGround | null = null;

/** The journey's height bands: set by its first window, so they never move while the player walks. */
let journey: { at: GeoPoint; bandScale: number } | null = null;

async function build(a: GroundAsk): Promise<ArrayBuffer> {
  if (journey?.at.lat !== a.anchor.lat || journey.at.lon !== a.anchor.lon) { low = wide = journey = cutGround = null; }
  if (!low || !same(low.at, a.wide)) {
    const g = lowlandGrid(a.wide.cx, a.wide.cz, (WIDE.n * WIDE.cellM) / 2), r = lowlandTiles(a.anchor, g);
    // a habitat with real-height rules stands at its real height: lowering would tilt its views
    low = { at: a.wide, of: habitatAt(a.anchor.lon, a.anchor.lat).woodRule.realHeight ? () => 0 : lowlandField(a.anchor, g, r, await fetchTiles(r)) };
  }
  const base = low.of, fr = tilesFor(a.anchor, fineGrid(a.fine)), wr = tilesFor(a.anchor, wideGrid(a.wide));
  journey ??= { at: a.anchor, bandScale: bandScaleFor(a.anchor.lat, base(a.fine.cx, a.fine.cz)) };
  const newWide = !wide || !same(wide.at, a.wide);
  const [ft, wt, cover] = await Promise.all([fetchTiles(fr), newWide ? fetchTiles(wr) : null, coverFor(a.anchor, a.fine)]);
  if (wt) wide = { at: a.wide, bytes: buildWide(a.anchor, a.wide, wr, wt, base) };
  const f = buildFine(a.anchor, a.fine, fr, ft, base, habitatAt(a.anchor.lon, a.anchor.lat).ground.rills, cutGround, a.first);
  cutGround = f.rills && { at: a.fine, rills: f.rills };
  const only = f.at.cut, rills = f.rills && (only ? runOut(f.rills.cells, only, a.fine.cx, a.fine.cz) : f.rills.cells);
  return packGround(f.fine, f.at, wide!.bytes, a.wide, { bandScale: journey.bandScale, cover, rills });
}

/** A baked file carries no streams (they compress badly): add them, keep its wide window. */
function open(bytes: ArrayBuffer): ArrayBuffer {
  const g = splitGround(bytes), fine = prepareDem(g.fine.slice().buffer), { lon, lat } = decodeDemHeader(bytes);
  journey = { at: { lon, lat }, bandScale: 1 }; low = cutGround = null; // the home country: the bands are written for it
  if (g.wide) wide = { at: g.wideAt, bytes: g.wide.slice() };
  return packGround(fine, g.at, g.wide, g.wideAt);
}

/** What the shade of the hills is worked out from: the last window. */
let hills: { h: Float32Array; m: number; cells: Uint8Array } | null = null;
/** The gullies' picture goes with the window; its first one comes without shade, or landing would wait for it. */
function pictured(p: GroundParts, sun: Sun | null): GroundParts {
  const cells = p.land.rills;
  hills = cells && { h: p.fine.grids[0]!.slice(), m: p.fine.side[0]!, cells: cells.slice() };
  return cells ? { ...p, land: { ...p.land, picture: rillPicture(hills!.h, hills!.m, cells, sun) } } : p;
}

let farCut: FarCut | null = null, farOf: GeoPoint | null = null;
async function far(a: FarAsk): Promise<Uint8Array | undefined> {
  const t = habitatAt(a.anchor.lon, a.anchor.lat).ground.rills;
  if (!t) { farCut = null; return undefined; }
  if (farOf?.lat !== a.anchor.lat || farOf.lon !== a.anchor.lon) farCut = null;
  const g = farGrid(a.wide), r = tilesFor(a.anchor, g);
  farCut = cutFar(resample(a.anchor, g, r, await fetchTiles(r)), a.wide, t, farCut);
  farOf = a.anchor;
  return rillPicture(farCut.h, FINE.n, farCut.rills.cells, a.sun);
}
const only = async (a: SunAsk | FarAsk): Promise<Omit<GroundReply, 'id'>> => a.only === 'far' ? { far: await far(a) }
  : { picture: hills ? rillPicture(hills.h, hills.m, hills.cells, a.sun) : undefined,
    far: farCut ? rillPicture(farCut.h, FINE.n, farCut.rills.cells, a.sun) : undefined };

const post = (r: GroundReply, move: Transferable[] = []): void => (self as unknown as Worker).postMessage(r, move);
let queue = Promise.resolve();
self.onmessage = (ev: MessageEvent): void => {
  const a = ev.data as GroundAsk | SunAsk | FarAsk;
  queue = queue.then(async () => {
    const t0 = performance.now();
    try {
      if ('only' in a) {
        const r = await only(a);
        post({ id: a.id, ...r, ms: performance.now() - t0 }, [r.picture, r.far].flatMap((p) => p ? [p.buffer as ArrayBuffer] : []));
        return;
      }
      const bytes = a.bytes ? open(a.bytes) : await build(a), parts = pictured(groundParts(bytes), a.first ? null : a.sun);
      post({ id: a.id, blob: new Blob([bytes]), parts, ms: performance.now() - t0 }, groundTransfer(parts));
    } catch (e) { post({ id: a.id, error: String(e) }); }
  });
};
