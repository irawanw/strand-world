import { describe, expect, it } from 'vitest';
import { isSea, paintGlobe, project, readCoordinates, unproject, writeCoordinates, type Picture } from './globeMath';

const view = { lon: 110, lat: -7, radius: 200 };

describe('start globe', () => {
  it('a clicked point projects back to the click', () => {
    for (const [x, y] of [[0, 0], [60, -40], [-150, 90], [10, 190]] as const) {
      const p = project(view, unproject(view, x, y)!)!;
      expect(p.x).toBeCloseTo(x, 6);
      expect(p.y).toBeCloseTo(y, 6);
    }
  });
  it('the far side and the space around the ball are nothing', () => {
    expect(project(view, { lon: -70, lat: 7 })).toBeNull();
    expect(unproject(view, 201, 0)).toBeNull();
  });
  it('north is up and east is right', () => {
    expect(project(view, { lon: 110, lat: 10 })!.y).toBeLessThan(0);
    expect(project(view, { lon: 120, lat: -7 })!.x).toBeGreaterThan(0);
  });
  it('paints the picture where project puts it; sea needs water all round', () => {
    const pic: Picture = { data: new Uint8ClampedArray(360 * 180 * 4), width: 360, height: 180 };
    for (let i = 0; i < 360 * 180; i++) pic.data.set([20, 60, 100, 255], i * 4);
    const land = { lon: 130.5, lat: 20.5 };
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) pic.data.set([200, 100, 20, 255], ((69 + j) * 360 + 310 + i) * 4);
    const out = new Uint8ClampedArray(400 * 400 * 4), at = project(view, land)!;
    for (const smooth of [false, true]) {
      paintGlobe(out, 400, view, pic, smooth);
      const o = (Math.floor(200 + at.y) * 400 + Math.floor(200 + at.x)) * 4;
      expect(out[o]!).toBeGreaterThan(out[o + 2]!);
    }
    expect(isSea(pic, land)).toBe(false);
    expect(isSea(pic, { lon: 133.5, lat: 20.5 })).toBe(false);
    expect(isSea(pic, { lon: -20, lat: 0 })).toBe(true);
  });
  it('reads what map sites copy, and nothing else', () => {
    expect(readCoordinates('27.9881, 86.9250')).toEqual({ lat: 27.9881, lon: 86.925 });
    expect(readCoordinates('(-7.94 112.95)')).toEqual({ lat: -7.94, lon: 112.95 });
    expect(readCoordinates(writeCoordinates({ lat: -7.9425, lon: 112.953 }))).toEqual({ lat: -7.9425, lon: 112.953 });
    for (const bad of ['', 'Bromo', '95, 10', '10', '10, 400']) expect(readCoordinates(bad)).toBeNull();
  });
});
