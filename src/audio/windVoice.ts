/* windVoice.ts - the wind, made from noise: it swells with the game's own gusts and never repeats.
 * Inputs: wind speed at the ear, share of grass and leaves around. Outputs: sound into the given node.
 * Invariants: the two ears swell apart from each other; a change glides, never steps.
 * How to change safely: numbers in config/sound.ts WIND_SOUND_V1. */
import { WIND_SOUND_V1 as W } from '../config/sound';
import { clamp } from '../core/math';

const NOISE_S = 11, GLIDE_S = 0.35;

/** Noise that falls with pitch like moving air (Kellet's pink filter). */
export function pinkNoise(n: number, rnd: () => number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(n);
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < n; i++) {
    const w = rnd() * 2 - 1;
    a = 0.99765 * a + w * 0.099046; b = 0.963 * b + w * 0.2965164; c = 0.57 * c + w * 1.0526913;
    out[i] = (a + b + c + w * 0.1848) * 0.16;
  }
  const k = Math.min(n >> 2, 4800); // the end runs into the start
  for (let i = 0; i < k; i++) { const u = (i / k) * Math.PI / 2; out[i] = out[i]! * Math.sin(u) + out[n - k + i]! * Math.cos(u); }
  return out.slice(0, n - k);
}

/** Loudness 0..1 of a wind speed. */
export const windLoudness = (mps: number): number => clamp((mps - W.calmMps) / (W.stormMps - W.calmMps), 0, 1) ** 1.25;

interface Ear { body: BiquadFilterNode; air: BiquadFilterNode; gains: { body: GainNode; air: GainNode; leaves: GainNode }; swell: number; flutter: number }

export class WindVoice {
  private readonly ears: Ear[];
  constructor(private readonly ctx: AudioContext, to: AudioNode, private readonly rnd: () => number) {
    const data = pinkNoise(Math.floor(NOISE_S * ctx.sampleRate), rnd), buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
    buf.copyToChannel(data, 0);
    this.ears = [-0.75, 0.75].map((side) => this.ear(buf, side, to));
  }

  private ear(buf: AudioBuffer, side: number, to: AudioNode): Ear {
    const ctx = this.ctx, src = ctx.createBufferSource(), pan = ctx.createStereoPanner();
    src.buffer = buf; src.loop = true; src.playbackRate.value = side < 0 ? 1 : 0.93;
    pan.pan.value = side; pan.connect(to);
    const band = (type: BiquadFilterType, hz: number, q: number): [BiquadFilterNode, GainNode] => {
      const f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = type; f.frequency.value = hz; f.Q.value = q; g.gain.value = 0;
      src.connect(f).connect(g).connect(pan);
      return [f, g];
    };
    const [body, b] = band('lowpass', W.body.hz, 0.3), [air, a] = band('bandpass', W.air.hz, 0.8), [, l] = band('bandpass', W.leaves.hz, 0.45);
    src.start(0, this.rnd() * buf.duration);
    return { body, air, gains: { body: b, air: a, leaves: l }, swell: 0, flutter: 0 };
  }

  /** `green` 0..1: how much around rustles. */
  update(dt: number, mps: number, green: number): void {
    const t = this.ctx.currentTime, set = (p: AudioParam, v: number): void => void p.setTargetAtTime(v, t, GLIDE_S);
    for (const e of this.ears) {
      const k = Math.min(1, dt / W.swellS), kick = Math.sqrt(2 * k);
      e.swell += -e.swell * k + (this.rnd() * 2 - 1) * 1.73 * kick * W.swell;
      e.flutter += -e.flutter * Math.min(1, 3 * k) + (this.rnd() * 2 - 1) * 1.73 * Math.sqrt(6 * k) * W.swell;
      const at = mps * clamp(1 + e.swell, 0.35, 2), loud = windLoudness(at) * W.gain;
      set(e.body.frequency, W.body.hz + W.body.perMps * at);
      set(e.air.frequency, W.air.hz + W.air.perMps * at);
      set(e.gains.body.gain, loud * 1.6);
      set(e.gains.air.gain, loud * W.air.share * (0.4 + at / W.stormMps) * 2);
      set(e.gains.leaves.gain, loud * W.leaves.share * (W.leaves.bare + (1 - W.leaves.bare) * green) * clamp(1 + e.flutter, 0.3, 2.2));
    }
  }
}
