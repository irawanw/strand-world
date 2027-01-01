/* globeMath.ts - the start globe seen from far away (orthographic), and the text a player may type.
 * Purpose: screen point <-> longitude/latitude, the picture on the ball, reading typed coordinates.
 * Inputs: a GlobeView (the point facing the viewer, the ball's radius in pixels); an equirectangular picture,
 *   180 W at the left and 90 N at the top (tools/bake_globe.py).
 * Invariants: pure, no DOM. Screen +x right, +y down, 0, 0 at the ball's middle. project and unproject undo
 *   each other on the near side; the far side is null.
 * How to change safely: globeMath.test.ts pins the round trip. */
import type { GeoPoint } from '../../world/earth/place';

export interface GlobeView { readonly lon: number; readonly lat: number; readonly radius: number }
export interface Picture { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number }
const RAD = Math.PI / 180;
/** The ground tiles end here (world/earth/place.ts). */
export const GLOBE_MAX_LAT = 84;

export const wrapLon = (lon: number): number => ((lon + 180) % 360 + 360) % 360 - 180;

export function project(v: GlobeView, p: GeoPoint): { x: number; y: number } | null {
  const d = (p.lon - v.lon) * RAD, a = p.lat * RAD, b = v.lat * RAD;
  if (Math.sin(b) * Math.sin(a) + Math.cos(b) * Math.cos(a) * Math.cos(d) < 0) return null;
  return {
    x: v.radius * Math.cos(a) * Math.sin(d),
    y: -v.radius * (Math.cos(b) * Math.sin(a) - Math.sin(b) * Math.cos(a) * Math.cos(d))
  };
}

export function unproject(v: GlobeView, x: number, y: number): GeoPoint | null {
  const px = x / v.radius, py = -y / v.radius, r2 = px * px + py * py;
  if (r2 > 1) return null;
  const pz = Math.sqrt(1 - r2), s = Math.sin(v.lat * RAD), c = Math.cos(v.lat * RAD);
  return { lon: wrapLon(v.lon + Math.atan2(px, pz * c - py * s) / RAD), lat: Math.asin(py * c + pz * s) / RAD };
}

/** True where the picture shows open sea all round a point (a small island counts as land). */
export function isSea(pic: Picture, p: GeoPoint): boolean {
  const cx = Math.floor(((p.lon + 180) / 360) * pic.width), cy = Math.floor(((90 - p.lat) / 180) * pic.height);
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const y = Math.min(pic.height - 1, Math.max(0, cy + j)), x = (cx + i + pic.width) % pic.width, o = (y * pic.width + x) * 4;
    if (pic.data[o + 2]! <= pic.data[o]! + 12) return false;
  }
  return true;
}

/** Paint the ball, size x size pixels, middle in the middle. `smooth` blends picture pixels (slower). */
export function paintGlobe(out: Uint8ClampedArray, size: number, v: GlobeView, pic: Picture, smooth: boolean): void {
  const s = Math.sin(v.lat * RAD), c = Math.cos(v.lat * RAD), W = pic.width, H = pic.height, src = pic.data;
  const sx = W / (2 * Math.PI), sy = H / Math.PI, lon0 = (v.lon * RAD + Math.PI) * sx;
  for (let j = 0, o = 0; j < size; j++) for (let i = 0; i < size; i++, o += 4) {
    const px = (i + 0.5 - size / 2) / v.radius, py = (size / 2 - j - 0.5) / v.radius, r2 = px * px + py * py;
    if (r2 >= 1) { out[o + 3] = 0; continue; }
    const pz = Math.sqrt(1 - r2);
    const u = lon0 + Math.atan2(px, pz * c - py * s) * sx + W - 0.5;
    const w = Math.min(H - 1.001, Math.max(0, (Math.PI / 2 - Math.asin(py * c + pz * s)) * sy - 0.5));
    const x0 = Math.floor(u) % W, y0 = Math.floor(w), a = (y0 * W + x0) * 4;
    const light = 0.5 + 0.55 * pz;
    if (smooth) {
      const fx = u - Math.floor(u), fy = w - y0, b = (y0 * W + (x0 + 1) % W) * 4, d = W * 4;
      for (let k = 0; k < 3; k++) {
        const top = src[a + k]! * (1 - fx) + src[b + k]! * fx, low = src[a + d + k]! * (1 - fx) + src[b + d + k]! * fx;
        out[o + k] = (top * (1 - fy) + low * fy) * light;
      }
    } else for (let k = 0; k < 3; k++) out[o + k] = src[a + k]! * light;
    out[o + 3] = Math.min(1, (1 - Math.sqrt(r2)) * v.radius) * 255; // a soft rim
  }
}

/** "27.98, 86.92" (latitude first, as map sites copy it), or null. */
export function readCoordinates(text: string): GeoPoint | null {
  const m = /^\s*\(?\s*(-?\d+(?:\.\d+)?)\s*°?\s*[,; ]\s*(-?\d+(?:\.\d+)?)\s*°?\s*\)?\s*$/.exec(text);
  const lat = Number(m?.[1]), lon = Number(m?.[2]);
  return m && Math.abs(lat) <= GLOBE_MAX_LAT && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

export function writeCoordinates(p: GeoPoint): string {
  return `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`;
}
