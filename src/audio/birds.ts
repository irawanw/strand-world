/* birds.ts - birds that sing from a perch of their own somewhere around the player.
 * Purpose: one comes now and then, sings a few songs from the same spot with pauses, and falls silent.
 * Inputs: where the player is, the hour, trees and bare land there, how near the sea is. Outputs: sound placed in space.
 * Invariants: nothing is timed evenly: waits, songs, takes, pitch and places are all drawn by chance.
 * How to change safely: species, hours and distances are rows of config/sound.ts. */
import { BIRDS, BIRDS_V1 as B, type Bird, type BirdId } from '../config/sound';
import { clamp, smoothstep } from '../core/math';
import type { SoundBank } from './soundBank';

export interface Ear { readonly x: number; readonly y: number; readonly z: number; readonly groundY: number }
export interface Around { readonly trees: number; readonly bare: number; /** 1 at the water, 0 far from it */ readonly sea: number }

/** Share of the birds that sing at an hour. */
export function singingAt(hour: number): number {
  const h = B.hours;
  for (let i = 0; i + 1 < h.length; i++) {
    const [a, u] = h[i]!, [b, v] = h[i + 1]!;
    if (hour >= a && hour < b) return u + ((v - u) * (hour - a)) / (b - a);
  }
  return 0;
}
/** How many live here, 0..1: woods full, meadows some, sand next to none. */
export function birdShare(a: Around): number {
  const green = B.grass + (1 - B.grass) * clamp(a.trees * 1.6, 0, 1);
  return Math.max(a.sea * 0.6, B.bare + (1 - a.bare) * (green - B.bare));
}

/** One of `ids` by how well the place suits it, or undefined where it suits none. */
export function whoSings(ids: readonly BirdId[], a: Around, u: number): BirdId | undefined {
  const wood = clamp(a.trees * 1.6, 0, 1), fit = (b: Bird): number => b.wood * wood + b.open * (1 - wood) + b.sea * a.sea;
  const w = ids.map((id) => fit(BIRDS[id]));
  let t = u * w.reduce((p, q) => p + q, 0);
  for (let i = 0; i < ids.length; i++) if ((t -= w[i]!) <= 0 && w[i]! > 0) return ids[i];
  return undefined;
}

interface Singer { readonly b: Bird; readonly pan: PannerNode;
  x: number; y: number; z: number; vx: number; vz: number; rate: number; left: number; next: number }

export class Birds {
  private singers: Singer[] = [];
  private wait = 2;
  constructor(private readonly ctx: AudioContext, private readonly bank: SoundBank, private readonly to: AudioNode, private readonly rnd: () => number) {}

  private between(r: readonly [number, number]): number { return r[0] + (r[1] - r[0]) * this.rnd(); }

  private perch(id: BirdId, e: Ear): Singer {
    const b: Bird = BIRDS[id], dir = this.rnd() * 2 * Math.PI, far = this.between(b.farM), fly = this.rnd() * 2 * Math.PI, v = b.driftMps ?? 0;
    const pan = this.ctx.createPanner(), dull = this.ctx.createBiquadFilter();
    pan.panningModel = 'HRTF'; pan.distanceModel = 'inverse'; pan.refDistance = B.besideM; pan.rolloffFactor = 0.9;
    dull.type = 'lowpass'; dull.frequency.value = 15000 / (1 + far / 70);
    pan.connect(dull).connect(this.to);
    const s = { b, pan, x: e.x + Math.cos(dir) * far, y: e.groundY + this.between(b.upM), z: e.z + Math.sin(dir) * far,
      vx: Math.cos(fly) * v, vz: Math.sin(fly) * v, rate: 0.95 + 0.1 * this.rnd(), left: Math.round(this.between(b.songs)), next: this.rnd() * 1.5 };
    this.seat(s);
    return s;
  }

  private seat(s: Singer): void {
    s.pan.positionX.value = s.x; s.pan.positionY.value = s.y; s.pan.positionZ.value = s.z;
  }

  update(dt: number, e: Ear, a: Around, hour: number, ids: readonly BirdId[], calm: number): void {
    const sky = 1 - smoothstep(B.skyM[0], B.skyM[1], e.y - e.groundY), share = singingAt(hour) * birdShare(a) * sky * calm;
    this.wait -= dt * share;
    if (this.wait <= 0) {
      this.wait = B.everyS * -Math.log(1 - 0.95 * this.rnd());
      const id = this.singers.length < B.atOnce ? whoSings(ids, a, this.rnd()) : undefined;
      if (id) this.singers.push(this.perch(id, e));
    }
    this.singers = this.singers.filter((s) => this.sing(s, dt, e));
  }

  /** False once it has sung its last, or the player is long gone. */
  private sing(s: Singer, dt: number, e: Ear): boolean {
    s.next -= dt;
    if (s.vx !== 0 || s.vz !== 0) { s.x += s.vx * dt; s.z += s.vz * dt; this.seat(s); }
    const gone = Math.hypot(s.x - e.x, s.y - e.y, s.z - e.z) > s.b.farM[1] * 3;
    if (s.next <= 0 && (s.left <= 0 || gone)) { setTimeout(() => s.pan.disconnect(), 1000 * s.b.slotS); return false; }
    if (s.next > 0) return true;
    const on = this.bank.play(s.b, s.pan, { rate: s.rate * (0.985 + 0.03 * this.rnd()), gain: B.gain * s.b.gain * (0.7 + 0.3 * this.rnd()), inS: 0 });
    if (on) { s.left--; s.next = s.b.slotS + this.between(s.b.restS) * (s.left > 0 ? 1 : 0); } else s.next = 0.5;
    return true;
  }
}
