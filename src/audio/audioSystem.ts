/* audioSystem.ts - what the player hears: steps, wind, birds, the sea and the night.
 * Inputs: camera, params (player, wind, hour, rain), the ground. Outputs: sound; `muted` (ui/soundButton.ts).
 * Invariants: silent and free until the first key or click (browsers allow no sound before); nothing here touches the picture.
 *   A step is heard at the low point of the head bob, so eye and ear agree.
 * How to change safely: loudness and species in config/sound.ts; what a step lands on in footing.ts. */
import type * as THREE from 'three';
import type { Params } from '../app/params';
import type { System } from '../app/systems';
import { MASTER_V1, NIGHT_V1, SOUNDSCAPES, STEP_SOUNDS, STEP_V1, SURF_V1, TROPIC_DEG, WIND_SOUND_V1 } from '../config/sound';
import { WATER_V1 } from '../config/water';
import { rngStream } from '../core/rng';
import { clamp, smoothstep } from '../core/math';
import { U } from '../render/shared/uniforms';
import { createHeightField } from '../world/height/createField';
import type { HeightV1 } from '../world/height/height';
import type { DemMap } from '../world/dem/demMap';
import { treadAt } from '../world/stairs';
import { Birds, type Ear } from './birds';
import { Footings } from './footing';
import { SoundBank } from './soundBank';
import { WindVoice } from './windVoice';

/** Seconds between two looks at the land around. */
const LOOK_S = 0.12, DIRS = 12;
interface Bed { readonly gain: GainNode; readonly dull: BiquadFilterNode; readonly out: AudioNode; src: AudioBufferSourceNode | undefined; file: string }
interface Rig { ctx: AudioContext; master: GainNode; bank: SoundBank; wind: WindVoice; birds: Birds;
  surf: Bed & { readonly pan: StereoPannerNode }; night: Bed }

export class AudioSystem implements System {
  readonly name = 'audio';
  private rig: Rig | null = null;
  /** Made with the game, asleep until `wake`: starting the browser's sound takes over a second on a busy page. */
  private readonly ctx = new AudioContext({ latencyHint: 'interactive' });
  private quiet = false;
  private readonly h: HeightV1;
  private readonly feet: Footings;
  private readonly rnd = rngStream(Math.floor(performance.timeOrigin % 1e9), 'sound', 0, 0);
  private strides = 0; private foot = 1; private airS = 0;
  private lookS = 0; private dir = 0;
  /** nearest water by direction, metres */
  private readonly shore = new Float32Array(DIRS).fill(Infinity);
  private land = { trees: 0, bare: 0 };

  constructor(private readonly camera: THREE.Camera, seed: number, private readonly params: Params, private readonly dem: DemMap | null) {
    this.h = createHeightField(seed, dem);
    this.feet = new Footings(seed, this.h, (x, z) => treadAt(x, z, (a, b) => this.h.heightAt(a, b)));
    for (const k of ['pointerdown', 'keydown'] as const) window.addEventListener(k, this.wake, { capture: true });
    document.addEventListener('visibilitychange', this.fade);
  }

  get muted(): boolean { return this.quiet; }
  set muted(v: boolean) { this.quiet = v; this.fade(); }

  /** Every key and click until the browser lets the sound run. */
  private readonly wake = (): void => {
    if (!this.rig) this.rig = this.build();
    else if (this.rig.ctx.state === 'running' || this.quiet) return;
    this.fade();
  };

  private build(): Rig {
    const { ctx } = this, master = ctx.createGain(), limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -8; limit.ratio.value = 8; limit.knee.value = 6;
    master.gain.value = 0;
    master.connect(limit).connect(ctx.destination);
    const bank = new SoundBank(ctx, this.rnd), pan = ctx.createStereoPanner();
    pan.connect(master);
    for (const s of Object.values(STEP_SOUNDS)) bank.want(s.file);
    return { ctx, master, bank, wind: new WindVoice(ctx, master, this.rnd), birds: new Birds(ctx, bank, master, this.rnd),
      surf: { ...this.bed(ctx, pan, SURF_V1.file), pan }, night: this.bed(ctx, master, '') };
  }

  private bed(ctx: AudioContext, out: AudioNode, file: string): Bed {
    const gain = ctx.createGain(), dull = ctx.createBiquadFilter();
    gain.gain.value = 0; dull.type = 'lowpass'; dull.frequency.value = 16000;
    gain.connect(dull).connect(out);
    return { gain, dull, out, src: undefined, file };
  }

  /** Come or go softly: muted, or the page is out of sight. */
  private readonly fade = (): void => {
    const r = this.rig;
    if (!r) return;
    const on = !this.quiet && !document.hidden;
    if (on) void r.ctx.resume();
    r.master.gain.setTargetAtTime(on ? MASTER_V1.gain : 0, r.ctx.currentTime, MASTER_V1.fadeS / 3);
    if (!on) setTimeout(() => { if (this.quiet || document.hidden) void r.ctx.suspend(); }, MASTER_V1.fadeS * 2000);
  };

  update(dt: number): void {
    const r = this.rig;
    if (!r || r.ctx.state !== 'running') { this.strides = this.params.player.strides; return; }
    this.step(r, dt);
    this.lookS += dt;
    if (this.lookS < LOOK_S) return;
    const p = this.camera.position, e: Ear = { x: p.x, y: p.y, z: p.z, groundY: Math.max(WATER_V1.seaLevelM, this.h.heightAt(p.x, p.z)) };
    this.look(e);
    this.air(r, e, this.lookS);
    this.lookS = 0;
  }

  private step(r: Rig, dt: number): void {
    const p = this.params.player, n = p.strides - this.strides, run = p.speedMps > STEP_V1.runMps;
    this.strides = p.strides;
    if (p.flying) { this.airS = 0; return; }
    const fell = p.grounded ? this.airS : 0;
    this.airS = p.grounded ? 0 : this.airS + dt;
    const lands = fell > 0.18;
    // running takes longer strides: every second low point
    if (!lands && (n <= 0 || !p.grounded || (run && p.strides % 2 === 1))) return;
    const s = STEP_V1, pos = this.camera.position, pace = run ? s.runGain : p.speedMps < s.crouchMps ? s.crouchGain : 1;
    const put = (loud: number, inS: number): void => {
      const row = STEP_SOUNDS[this.feet.footingAt(pos.x, pos.z, this.rnd())], pan = r.ctx.createStereoPanner(), either = (): number => this.rnd() * 2 - 1;
      this.foot = -this.foot;
      pan.pan.value = this.foot * s.side * (0.7 + 0.6 * this.rnd());
      pan.connect(r.master);
      r.bank.play(row, pan, { rate: 1 + either() * s.pitch, gain: row.gain * loud * 10 ** ((either() * s.loudDb) / 20), inS });
      setTimeout(() => pan.disconnect(), 1500);
    };
    if (!lands) { put(pace, this.rnd() * s.lateS); return; }
    put(s.land, 0); put(s.land * 0.75, 0.03 + 0.04 * this.rnd());
  }

  /** One direction a turn: how far the water is; and what grows here. */
  private look(e: Ear): void {
    const d = (this.dir = (this.dir + 1) % DIRS), a = (d / DIRS) * 2 * Math.PI;
    this.shore[d] = SURF_V1.ringsM.find((m) => this.h.heightAt(e.x + Math.cos(a) * m, e.z + Math.sin(a) * m) < WATER_V1.seaLevelM) ?? Infinity;
    if (d % 4 === 0) this.land = this.feet.openness(e.x, e.z);
  }

  private air(r: Rig, e: Ear, dt: number): void {
    const { params, land, camera } = this, t = r.ctx.currentTime, agl = e.y - e.groundY, m = camera.matrixWorld.elements, l = r.ctx.listener;
    l.positionX.value = e.x; l.positionY.value = e.y; l.positionZ.value = e.z;
    l.forwardX.setTargetAtTime(-m[8]!, t, 0.05); l.forwardY.setTargetAtTime(-m[9]!, t, 0.05); l.forwardZ.setTargetAtTime(-m[10]!, t, 0.05);
    l.upX.value = m[4]!; l.upY.value = m[5]!; l.upZ.value = m[6]!;
    const w = WIND_SOUND_V1, rush = params.player.flying ? Math.min(w.rushMaxMps, params.player.speedMps * w.rush) : 0;
    const low = 1 - smoothstep(0, 60, agl), green = (1 - land.bare) * (0.55 + 0.45 * land.trees) * low;
    r.wind.update(dt, params.wind.localMps + rush + w.highMps * clamp(agl / w.highM, 0, 1), green);
    const near = Math.min(...this.shore), sea = Math.exp(-Math.hypot(near, agl) / SURF_V1.heardM);
    this.surf(r, near, sea);
    const scape = SOUNDSCAPES[Math.abs(this.dem?.header.lat ?? 90) < TROPIC_DEG ? 'tropic' : 'mild'], calm = clamp(1 - params.rainAmount, 0, 1);
    r.birds.update(dt, e, { ...land, sea }, params.timeOfDay * 24, scape.birds, calm);
    const n = NIGHT_V1, dark = 1 - smoothstep(n.sunUp[0], n.sunUp[1], U.uSunDir.value.y);
    const under = 1 - smoothstep(n.skyM[0], n.skyM[1], agl), alive = n.bare + (1 - n.bare) * (1 - land.bare);
    this.bedTo(r, r.night, scape.night, dark * calm * under * alive * scape.nightGain);
  }

  /** The surf comes from where the water is nearest, duller from afar. */
  private surf(r: Rig, near: number, sea: number): void {
    const t = r.ctx.currentTime;
    this.bedTo(r, r.surf, SURF_V1.file, sea < 0.01 ? 0 : sea * SURF_V1.gain);
    if (near === Infinity) return;
    let x = 0, z = 0;
    this.shore.forEach((d, i) => {
      const k = Math.exp(-d / SURF_V1.heardM), a = (i / DIRS) * 2 * Math.PI;
      x += Math.cos(a) * k; z += Math.sin(a) * k;
    });
    const m = this.camera.matrixWorld.elements, side = (x * m[0]! + z * m[2]!) / (Math.hypot(x, z) + 1e-3);
    r.surf.pan.pan.setTargetAtTime(clamp(side, -1, 1) * SURF_V1.side * smoothstep(0, 60, near), t, 0.4);
    r.surf.dull.frequency.setTargetAtTime(14000 / (1 + (near / SURF_V1.dullM) * 6), t, 0.5);
  }

  /** Glide a bed to a loudness; it is fetched when first heard and let go when silent. */
  private bedTo(r: Rig, b: Bed, file: string, gain: number): void {
    if (b.src && (gain <= 0.001 || b.file !== file)) {
      if (b.gain.gain.value < 0.002) { b.src.stop(); b.src.disconnect(); b.src = undefined; }
      gain = 0;
    } else if (!b.src && gain > 0.001) { b.file = file; b.src = r.bank.loop(file, b.gain); }
    b.gain.gain.setTargetAtTime(gain, r.ctx.currentTime, 0.9);
  }

  dispose(): void {
    for (const k of ['pointerdown', 'keydown'] as const) window.removeEventListener(k, this.wake, { capture: true });
    document.removeEventListener('visibilitychange', this.fade);
    void this.rig?.ctx.close();
  }
}
