/* flightPath.ts - the camera's way from one place on Earth to another, seen from space.
 * Purpose: up from the ground, round the globe, down again, in one smooth move.
 * Inputs: both places, seconds since the start, when the new place was ready (null = not yet).
 * Outputs: newFlight, flightAt -> { lon, lat, h (earth radii above the ground), done }.
 * Invariants: pure. h moves evenly in its logarithm, so the zoom feels even. Before the place is ready the
 *   camera waits above it, still sinking a little: it never stands still and never arrives early.
 * How to change safely: LOW_H must stay inside the cloud veil (flight.worker.ts), or the cut to the game shows. */
import type { GeoPoint } from '../../world/earth/place';

const RAD = Math.PI / 180;
/** Lowest height (11 km), and where the wait above the new place begins (300 km). */
export const LOW_H = 0.0018;
const WAIT_H = 0.05;
const T = { up: 2.4, downTo: 2.2, last: 1.9 };

export interface Flight { readonly from: GeoPoint; readonly to: GeoPoint; readonly arc: number; readonly top: number; readonly cross: number }
export interface FlightView extends GeoPoint { readonly h: number; readonly done: boolean }
type V3 = readonly [number, number, number];

const dir = (p: GeoPoint): V3 => [Math.cos(p.lat * RAD) * Math.cos(p.lon * RAD), Math.cos(p.lat * RAD) * Math.sin(p.lon * RAD), Math.sin(p.lat * RAD)];
const ease = (t: number): number => { const u = Math.min(1, Math.max(0, t)); return u * u * u * (u * (6 * u - 15) + 10); };
const zoom = (a: number, b: number, t: number): number => a * (b / a) ** t;

export function newFlight(from: GeoPoint, to: GeoPoint): Flight {
  const a = dir(from), b = dir(to), arc = Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  return { from, to, arc, top: Math.min(1.9, 0.12 + 1.5 * arc), cross: 1 + 0.9 * arc };
}

/** Along the great circle; u 0..1. Turning about its axis also works half-way round the world. */
function between(f: Flight, u: number): GeoPoint {
  const a = dir(f.from), b = dir(f.to);
  let x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0], n = Math.hypot(x, y, z);
  if (n < 1e-5) { if (f.arc < 1) return f.to; x = -a[1]; y = a[0]; z = 0; n = Math.hypot(x, y) || 1; } // any way round is as short
  x /= n; y /= n; z /= n;
  const c = Math.cos(u * f.arc), s = Math.sin(u * f.arc), px = a[0] * c + (y * a[2] - z * a[1]) * s;
  const py = a[1] * c + (z * a[0] - x * a[2]) * s, pz = a[2] * c + (x * a[1] - y * a[0]) * s;
  return { lon: Math.atan2(py, px) / RAD, lat: Math.atan2(pz, Math.hypot(px, py)) / RAD };
}

export function flightAt(f: Flight, t: number, readyAt: number | null): FlightView {
  const cross0 = T.up * 0.55, cross1 = T.up + f.cross, at = between(f, ease((t - cross0) / (cross1 - cross0)));
  if (t < T.up) return { ...at, h: zoom(LOW_H, f.top, ease(t / T.up)), done: false };
  const down0 = T.up + f.cross * 0.6, down1 = down0 + T.downTo;
  if (t < down1) return { ...at, h: zoom(f.top, WAIT_H, ease((t - down0) / T.downTo)), done: false };
  const go = readyAt === null ? Infinity : Math.max(readyAt, down1);
  const wait = WAIT_H * Math.exp(-0.05 * (Math.min(t, go) - down1));
  const u = t <= go ? 0 : (t - go) / T.last;
  return { ...f.to, h: zoom(wait, LOW_H, u * u * (3 - 2 * u) * (u < 1 ? 1 : 0) + (u >= 1 ? 1 : 0)), done: u >= 1 };
}
