import { existsSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { decodeDem, bakeGullies } from '../dem/demMap';
import { buildFine, buildWide, centreFor, decodeGround, fineGrid, packGround, wideGrid, type Centre, sameLand } from './groundWindow';
import { lower, lowlandField, lowlandGrid } from './lowland';
import { geoAt, placeFromQuery, tileColumn, tilesFor, TILE_PX, type GeoPoint, type GridSpec, type Tiles } from './place';
import { findStart } from './startSpot';

const DIR = 'assets/raw/dem/mh/12', LEVEN = { lon: -5.192884, lat: 56.666173 };
const cached = async (p: GeoPoint, g: GridSpec): Promise<Tiles> => {
  const r = tilesFor(p, g);
  return Promise.all(Array.from({ length: r.cols * r.rows }, async (_, k) => {
    const f = `${DIR}/${r.x0 + (k % r.cols)}/${r.y0 + Math.floor(k / r.cols)}.webp`;
    if (!existsSync(f)) return null;
    const d = await sharp(f).ensureAlpha().raw().toBuffer();
    return Float32Array.from({ length: TILE_PX * TILE_PX }, (_x, i) => d[i * 4]! * 256 + d[i * 4 + 1]! + d[i * 4 + 2]! / 256 - 32768);
  }));
};
const none = (): number => 0;

describe('place', () => {
  it('reads lat,lon and refuses anything else', () => {
    expect(placeFromQuery('?at=56.67,-5.19')).toEqual({ lat: 56.67, lon: -5.19 });
    for (const q of ['', '?at=', '?at=1', '?at=a,b', '?at=89,0', '?at=0,181']) expect(placeFromQuery(q)).toBeNull();
  });
  it('wraps over the date line', () => {
    const r = tilesFor({ lat: -16.8, lon: 179.999 }, fineGrid({ cx: 0, cz: 0 }));
    expect(new Set(Array.from({ length: r.cols }, (_, i) => tileColumn(r.x0 + i, 12))).has(0)).toBe(true);
    expect(geoAt({ lat: 0, lon: 179.999 }, 1000, 0).lon).toBeLessThan(-179.9);
  });
  it('finds a gentle dry start, none on open sea', () => {
    expect(findStart(() => 0)).toBeNull();
    const s = findStart((x) => (x < 900 ? 0 : 20 + (x - 900) * 0.02))!;
    expect(s.x).toBeGreaterThan(890);
    expect(Math.hypot(s.x, s.z)).toBeLessThan(1500);
  });
});

describe('lowland', () => {
  it('never moves the coast, never sinks high country, rises with the ground', () => {
    expect([lower(0, 0), lower(-1.6, 0), lower(300, 0)]).toEqual([0, 0, 300]);
    let last = 0;
    for (let h = 4000; h < 5200; h += 7) { const v = lower(h, 4490); expect(v).toBeGreaterThan(3.9); expect(v).toBeGreaterThanOrEqual(last); last = v; }
  });
  it('is the same field whichever window asks', () => {
    const p = { lon: 85, lat: 30 }, field = (cx: number) => {
      const g = lowlandGrid(cx, 0, 9000), r = tilesFor(p, g);
      return lowlandField(p, g, r, Array.from({ length: r.cols * r.rows }, (_, k) => Float32Array.from({ length: TILE_PX * TILE_PX },
        (_x, i) => 3000 + 900 * Math.sin(((r.x0 + (k % r.cols)) * TILE_PX + (i % TILE_PX)) / 61))));
    };
    const a = field(0), b = field(2000);
    for (let x = -6000; x <= 8000; x += 500) expect(Math.abs(a(x, 300) - b(x, 300))).toBeLessThan(0.01);
    expect(a(0, 0)).toBeGreaterThan(1500);
  });
});

describe('groundWindow', () => {
  it('slides only when the player has left the middle', () => {
    const c = { cx: 0, cz: 0 };
    expect(centreFor(c, 1200, -900, false)).toBe(c);
    expect(centreFor(c, 1400, 0, false)).toEqual({ cx: 2000, cz: 0 });
  });
  it.runIf(existsSync(`${DIR}/1988/1261.webp`))('rebuilds the shipped map, and two windows agree', async () => {
    const at = async (c: Centre) => { const g = fineGrid(c); return buildFine(LEVEN, c, tilesFor(LEVEN, g), await cached(LEVEN, g), none).fine; };
    const a0 = await at({ cx: 0, cz: 0 }), b0 = await at({ cx: 2000, cz: -2000 });
    const raw = readFileSync('public/dem/leven.bin');
    const ship = decodeDem(bakeGullies(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer));
    const a = decodeGround(packGround(a0, { cx: 0, cz: 0 }, null, { cx: 0, cz: 0 }));
    const b = decodeGround(packGround(b0, { cx: 2000, cz: -2000 }, null, { cx: 0, cz: 0 }));
    let ab = 0, as = 0, g = 0;
    for (let x = -4000; x <= 6000; x += 173) for (let z = -6000; z <= 4000; z += 131) {
      for (const cut of [0, 1, 2] as const) ab = Math.max(ab, Math.abs(a.sampleM(x, z, cut) - b.sampleM(x, z, cut)));
      g = Math.max(g, Math.abs(a.gullyAt(x, z) - b.gullyAt(x, z)));
      as = Math.max(as, Math.abs(a.sampleM(x, z, 0) - ship.sampleM(x, z, 0)));
    }
    console.info(`windows differ ${ab.toFixed(4)} m, gully ${g.toFixed(3)}, shipped ${as.toFixed(3)} m`);
    expect(ab).toBeLessThan(0.01);
    expect(g).toBeLessThan(0.1);
    expect(as).toBeLessThan(0.6);
  }, 60000);
  it('hands over from the fine to the wide window without a step', () => {
    const p = { lon: 10, lat: 45 }, c = { cx: 0, cz: 0 }, flat = (r: { cols: number; rows: number }, m: number): Tiles =>
      Array.from({ length: r.cols * r.rows }, () => new Float32Array(TILE_PX * TILE_PX).fill(m));
    const rf = tilesFor(p, fineGrid(c)), rw = tilesFor(p, wideGrid(c));
    const m = decodeGround(packGround(buildFine(p, c, rf, flat(rf, 100), none).fine, c, buildWide(p, c, rw, flat(rw, 140), none), c));
    expect(m.sampleM(0, 0)).toBeCloseTo(100, 1);
    expect(m.sampleM(20000, 0)).toBeCloseTo(140, 1);
    let last = m.sampleM(7000, 0);
    for (let x = 7000; x < 8400; x += 10) { const h = m.sampleM(x, 0); expect(Math.abs(h - last)).toBeLessThan(1.5); last = h; }
    expect(m.weight(30000, 0)).toBe(1);
  }, 30000);
});

it('tells a walk from a journey', () => {
  const here = { cx: 2000, cz: -4000 };
  const at = (cx: number): boolean => sameLand(here, { cx, cz: -4000 });
  expect([at(8000), at(50_000), at(-46_000)]).toEqual([true, false, false]);
});
