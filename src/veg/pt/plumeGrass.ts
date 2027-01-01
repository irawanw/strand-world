/* plumeGrass.ts - a tuft of plumed savanna grass in true geometry: arching blades, thin stems, soft nodding heads.
 * Purpose: the plant kit draws every plumed grass as three crossed cards; a player stands in the middle of this one.
 * Inputs: PlumeForm (numbers of the habitat's row), height, seed. Outputs: growPlume -> the worker's wire format, three
 *   levels and plain white maps (the colour is in the vertices).
 * Invariants: pure and deterministic; level 1 has the same blades, stems and heads as level 0 with fewer, wider
 *   bristles; level 2 is level 1 (past it the far picture takes over, baked from level 0).
 * How to change safely: a look is a row's numbers; triangles per plant times its `cap` is the near cost. */
import type { PtWireGeo, PtWireMap, PtWireMaps } from './ptBuild';
import { hash3 } from '../../world/noise/hashNoise';

type Rgb = readonly [number, number, number];
/** Lengths are shares of the plant's height; colours linear. */
export interface PlumeForm {
  readonly blades: number; readonly bladeLen: number; readonly bladeW: number;
  readonly stems: number; readonly headLen: number; readonly headR: number;
  /** how far the stems lean out and how far their tops nod over */
  readonly spread: number; readonly nod: number;
  /** the stems come up scattered over a circle of this radius, out of other grass (absent = from one foot) */
  readonly wide?: number;
  readonly foot: Rgb; readonly tip: Rgb; readonly head: Rgb;
}
type V3 = [number, number, number];
const add = (a: V3, b: V3, k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const unit = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

class Sink {
  private readonly pos: number[] = []; private readonly nor: number[] = []; private readonly col: number[] = [];
  private readonly uv: number[] = []; private readonly wind: number[] = []; private readonly idx: number[] = [];
  /** `loose` 0..1: how much the wind shakes this point; `phase` 0..1 per blade or head. */
  point(p: V3, n: V3, c: Rgb, k: number, loose: number, phase: number): number {
    this.pos.push(...p); this.nor.push(...n); this.col.push(c[0] * k, c[1] * k, c[2] * k); this.uv.push(0.5, 0.5);
    this.wind.push(Math.round(255 * loose), Math.round(255 * phase), 120, 255);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number): void { this.idx.push(a, b, c); }
  geo(): PtWireGeo {
    return { index: Uint16Array.from(this.idx), attrs: {
      position: { data: Float32Array.from(this.pos), itemSize: 3 }, normal: { data: Float32Array.from(this.nor), itemSize: 3 },
      color: { data: Float32Array.from(this.col), itemSize: 3 }, uv: { data: Float32Array.from(this.uv), itemSize: 2 },
      wind: { data: Uint8Array.from(this.wind) as unknown as Uint16Array, itemSize: 4, normalized: true } } };
  }
}
/** Points along a ribbon that narrows to a tip. */
function ribbon(s: Sink, at: (t: number) => V3, side: V3, width: (t: number) => number, steps: number,
  colour: (t: number) => { c: Rgb; k: number }, loose: (t: number) => number, phase: number): void {
  let a = -1, b = -1;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, p = at(t), w = width(t) / 2, { c, k } = colour(t);
    const out = unit([at(1)[0] - at(0)[0], 0, at(1)[2] - at(0)[2]]), n = unit([out[0] * 0.5, 1, out[2] * 0.5]);
    const l = s.point(add(p, side, -w), n, c, k, loose(t), phase);
    if (i === steps) { s.tri(a, b, l); return; }
    const r = s.point(add(p, side, w), n, c, k, loose(t), phase);
    if (i > 0) { s.tri(a, b, l); s.tri(b, r, l); }
    a = l; b = r;
  }
}

/** A bottle brush round the last stretch of a stem: bristles on a thin core, longest in the middle. */
function head(s: Sink, at: (t: number) => V3, from: number, r: number, c: Rgb, k: number, bristles: number, phase: number, rnd: (n: number) => number): void {
  const wide = r * 1.5 / Math.sqrt(bristles);
  for (let h = 0; h < bristles; h++) {
    const u = (h + rnd(h)) / bristles, t = from + (1 - from) * u, p = at(t), d = unit(add(at(Math.min(1, t + 0.02)), at(t - 0.02), -1));
    const x = unit(cross(d, [0.31, 0.2, 0.93])), y = cross(d, x), a = h * 2.4;
    const n = unit(add(add([0, 0, 0], x, Math.cos(a)), y, Math.sin(a))), side = cross(n, d), up = unit(add(n, [0, 1, 0], 0.9));
    const long = r * (0.45 + 0.75 * Math.sin(Math.PI * Math.min(1, 0.12 + 0.86 * u))) * (0.8 + 0.4 * rnd(h + 500));
    const end = add(add(p, n, long), d, long * 1.9), foot = add(p, d, -r * 0.3);
    const dark = k * 0.8, l = s.point(add(foot, side, -wide), up, c, dark, 0.5, phase), q = s.point(add(foot, side, wide), up, c, dark, 0.5, phase);
    s.tri(l, q, s.point(end, up, c, k * 1.08, 0.6, phase));
  }
}

function tuft(f: PlumeForm, h: number, seed: number, fine: boolean): PtWireGeo {
  const s = new Sink(), R = (i: number, k: number): number => hash3(i, k, seed), TAU = 2 * Math.PI;
  for (let i = 0; i < f.blades; i++) {
    const a = (i + R(i, 1)) / f.blades * TAU, out: V3 = [Math.cos(a), 0, Math.sin(a)], len = h * f.bladeLen * (0.65 + 0.5 * R(i, 2));
    const arch = 0.35 + 0.6 * R(i, 3), r0 = 0.05 * h * R(i, 4), k = 0.85 + 0.3 * R(i, 5);
    ribbon(s, (t) => add([out[0] * r0, -0.02 * h, out[2] * r0],
      [out[0] * arch * 0.75 * t * t + out[0] * 0.14 * t, t - 0.42 * arch * t * t, out[2] * arch * 0.75 * t * t + out[2] * 0.14 * t], len),
      [-out[2], 0, out[0]], (t) => f.bladeW * h * (1 - t * 0.5), fine ? 4 : 3,
      (t) => ({ k, c: [0, 1, 2].map((q) => f.foot[q]! + (f.tip[q]! - f.foot[q]!) * t) as unknown as Rgb }), (t) => 0.55 * t * t, R(i, 6));
  }
  for (let i = 0; i < f.stems; i++) {
    const a = (i + R(i, 11)) / f.stems * TAU, lean = f.spread * (0.3 + 0.8 * R(i, 12)), nod = f.nod * (0.6 + 0.8 * R(i, 13));
    const tall = h * (0.78 + 0.24 * R(i, 14));
    const r0 = (f.wide ?? 0) * h * Math.sqrt(R(i, 19)), turn = TAU * R(i, 20), x0 = r0 * Math.cos(turn), z0 = r0 * Math.sin(turn);
    const at = (t: number): V3 => [x0 + Math.cos(a) * tall * (lean * t + nod * t ** 5), tall * (t - 0.55 * nod * t ** 6),
      z0 + Math.sin(a) * tall * (lean * t + nod * t ** 5)];
    const from = 1 - f.headLen * (0.85 + 0.3 * R(i, 15)), phase = R(i, 16);
    ribbon(s, (t) => at(t), [-Math.sin(a), 0, Math.cos(a)], () => 0.006 * h, 2, () => ({ c: f.tip, k: 0.9 }), (t) => 0.45 * t, phase);
    head(s, at, from, f.headR * h * (0.85 + 0.3 * R(i, 17)), f.head, 0.86 + 0.2 * R(i, 18), fine ? 110 : 34, phase, (n) => R(n, 40 + i));
  }
  return s.geo();
}

const plain = (r: number, g: number, b: number): PtWireMap => {
  const data = new Uint8Array(8 * 8 * 4);
  for (let i = 0; i < data.length; i += 4) data.set([r, g, b, 255], i);
  return { data, w: 8, h: 8 };
};
const bare = (): PtWireGeo => ({ index: new Uint16Array(0), attrs: Object.fromEntries(
  [['position', 3], ['normal', 3], ['color', 3], ['uv', 2], ['joint', 3]].map(([n, k]) => [n, { data: new Float32Array(0), itemSize: k as number }])) });

export function growPlume(f: PlumeForm, heightM: number, seed: number): { lods: { wood: PtWireGeo; leaf: PtWireGeo }[]; maps: PtWireMaps } {
  const set = (): PtWireMaps['leaf'] => ({ albedo: plain(255, 255, 255), normal: plain(128, 128, 255), orm: plain(255, 200, 0) });
  const mid = { wood: bare(), leaf: tuft(f, heightM, seed, false) };
  return { lods: [{ wood: bare(), leaf: tuft(f, heightM, seed, true) }, mid, mid], maps: { bark: set(), leaf: set() } };
}
