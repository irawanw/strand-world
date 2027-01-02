/* stairs.ts - a staircase up a real slope and a terrace on one: their lines, and where the feet stand on them.
 * Purpose: one shape for the picture (render/scatter/stairsSystem.ts) and the walker (player/ground.ts).
 * Inputs: the place's row (config/placeScenes.ts), the ground. Outputs: openStairs, stairsRow, layStairs, layDeck, treadAt.
 * Invariants: a place may also have a terrace to look from. The line is the tight string over the ground (never below it), so steps neither sink nor hang far; its
 *   top is the highest ground near the named crest. Without a row treadAt is -Infinity and costs one test.
 * How to change safely: sizes here in STAIRS; places in the config row. */
import { PLACE_SCENES } from '../config/placeScenes';

export const STAIRS = { widthM: 2.6, riseM: 0.18, liftM: 0.16, overM: 26 } as const;
export interface StairsRow { readonly foot: readonly [number, number]; readonly top: readonly [number, number]; readonly railM: number }
export interface StairLine { readonly x0: number; readonly z0: number; readonly dx: number; readonly dz: number; readonly y: Float32Array }

export type HeightAt = (x: number, z: number) => number;
/** A level terrace: middle, unit vector it looks along, its height. */
export interface Deck { readonly x: number; readonly z: number; readonly fx: number; readonly fz: number; readonly y: number }
export const DECK = { halfWideM: 3.5, aheadM: 1.45, behindM: 2 } as const;

let row: StairsRow | null = null, line: StairLine | null = null, deck: Deck | null = null;
let deckAt: { x: number; z: number; yaw: number; liftM: number } | null = null;
/** What a place built for its visitors; call it before anything asks where the ground is. */
export function openStairs(place: string | undefined, at: { x: number; z: number }): void {
  const p = PLACE_SCENES[place ?? ''], s = p?.stairs, d = p?.deck;
  line = null; deck = null;
  row = s ? { foot: [at.x + s.foot[0], at.z + s.foot[1]], top: [at.x + s.top[0], at.z + s.top[1]], railM: s.railM } : null;
  deckAt = d ? { x: at.x + d.x, z: at.z + d.z, yaw: d.yaw, liftM: d.liftM } : null;
}
export const stairsRow = (): StairsRow | null => row;
/** The terrace, `liftM` above the ground behind it. */
export function layDeck(groundAt: HeightAt): Deck | null {
  if (!deckAt) return null;
  const fx = -Math.sin(deckAt.yaw), fz = -Math.cos(deckAt.yaw), b = DECK.behindM;
  return (deck = { x: deckAt.x, z: deckAt.z, fx, fz, y: groundAt(deckAt.x - fx * b, deckAt.z - fz * b) + deckAt.liftM });
}

/** Lay the line over the ground, one point a metre. */
export function layStairs(r: StairsRow, groundAt: HeightAt): StairLine {
  const [x0, z0] = r.foot, lx = r.top[0] - x0, lz = r.top[1] - z0, l = Math.hypot(lx, lz), dx = lx / l, dz = lz / l;
  const g: number[] = [];
  for (let i = 0; i <= l + STAIRS.overM; i++) {
    let h = -Infinity;
    for (const s of [-1, 0, 1]) h = Math.max(h, groundAt(x0 + dx * i - dz * s * STAIRS.widthM * 0.5, z0 + dz * i + dx * s * STAIRS.widthM * 0.5));
    g.push(h + STAIRS.liftM);
  }
  let top = g.length - 1;
  for (let i = Math.floor(l - STAIRS.overM); i < g.length; i++) if (g[i]! > g[top]!) top = i;
  const hull: number[] = [];
  const over = (a: number, b: number, c: number): boolean => (g[b]! - g[a]!) * (c - a) > (g[c]! - g[a]!) * (b - a);
  for (let i = 0; i <= top; i++) {
    while (hull.length > 1 && !over(hull[hull.length - 2]!, hull[hull.length - 1]!, i)) hull.pop();
    hull.push(i);
  }
  const y = new Float32Array(top + 1);
  for (let k = 0; k + 1 < hull.length; k++) for (let a = hull[k]!, b = hull[k + 1]!, i = a; i <= b; i++) y[i] = g[a]! + ((g[b]! - g[a]!) * (i - a)) / (b - a);
  return (line = { x0, z0, dx, dz, y });
}

/** Height of what is built under a point, -Infinity where nothing is. */
export function treadAt(x: number, z: number, groundAt: HeightAt): number {
  if (deckAt && Math.abs(x - deckAt.x) < 5 && Math.abs(z - deckAt.z) < 5) {
    const d = deck ?? layDeck(groundAt)!, t = (x - d.x) * d.fx + (z - d.z) * d.fz, s = (z - d.z) * d.fx - (x - d.x) * d.fz;
    if (t <= DECK.aheadM && t >= -DECK.behindM && Math.abs(s) <= DECK.halfWideM) return d.y;
  }
  if (!line) return -Infinity;
  const px = x - line.x0, pz = z - line.z0, t = px * line.dx + pz * line.dz, s = Math.abs(pz * line.dx - px * line.dz), n = line.y.length - 1;
  if (t < 0 || t >= n || s > STAIRS.widthM / 2) return -Infinity;
  const i = Math.floor(t);
  return line.y[i]! + (line.y[i + 1]! - line.y[i]!) * (t - i);
}
