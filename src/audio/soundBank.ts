/* soundBank.ts - the recordings: fetched when first wanted, played with a little chance in them.
 * Inputs: an AudioContext, assets/sound/*.ogg. Outputs: SoundBank.want (undefined until it is there), play, loop.
 * Invariants: a file that cannot be had stays silent and is not asked for again. The same take never comes twice in a row.
 * How to change safely: files are cut by tools/bake_sounds.py into equal slots (config/sound.ts). */
import type { Recording } from '../config/sound';

const URLS = import.meta.glob<string>('../../assets/sound/*.ogg', { query: '?url', import: 'default', eager: true });

/** A take out of `n`, never the last one again. */
export function otherTake(n: number, last: number | undefined, u: number): number {
  if (n < 2 || last === undefined) return Math.min(n - 1, Math.floor(u * n));
  const k = Math.min(n - 2, Math.floor(u * (n - 1)));
  return k >= last ? k + 1 : k;
}

export interface PlayHow { readonly rate: number; readonly gain: number; readonly inS: number }

export class SoundBank {
  private readonly got = new Map<string, AudioBuffer | null>();
  private readonly last = new Map<string, number>();
  constructor(private readonly ctx: AudioContext, private readonly rnd: () => number) {}

  want(file: string): AudioBuffer | undefined {
    const b = this.got.get(file);
    if (b === undefined) {
      this.got.set(file, null);
      const url = URLS[`../../assets/sound/${file}.ogg`];
      if (url) fetch(url).then((r) => r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`)))
        .then((a) => this.ctx.decodeAudioData(a)).then((a) => this.got.set(file, a)).catch((e: unknown) => console.warn(`sound ${file}: ${String(e)}`));
    }
    return b ?? undefined;
  }

  /** One take of a recording into `to`; false while it is still on its way. */
  play(r: Recording, to: AudioNode, how: PlayHow): boolean {
    const b = this.want(r.file);
    if (!b) return false;
    const k = otherTake(r.takes, this.last.get(r.file), this.rnd()), src = this.ctx.createBufferSource(), g = this.ctx.createGain();
    this.last.set(r.file, k);
    src.buffer = b; src.playbackRate.value = how.rate; g.gain.value = how.gain;
    src.connect(g).connect(to);
    src.onended = () => g.disconnect();
    src.start(this.ctx.currentTime + how.inS, k * r.slotS, r.slotS);
    return true;
  }

  /** An endless bed, started somewhere in its middle; undefined while it is on its way. */
  loop(file: string, to: AudioNode): AudioBufferSourceNode | undefined {
    const b = this.want(file);
    if (!b) return undefined;
    const src = this.ctx.createBufferSource();
    src.buffer = b; src.loop = true;
    src.connect(to);
    src.start(0, this.rnd() * b.duration);
    return src;
  }
}
