/* lod3.ts - OAK3-LOD L3: the clump-shell handover at the far band.
 * A slow 2 s eased scale morph (HARD RULE) grows the shells while the leaf chunks stay drawn;
 * once fully arrived the chunks are hidden. applyLod must run AFTER update() each frame, and
 * skip its per-chunk tier pick while chunksHidden is true. */
import type { LodShellStage } from './lodShells';

export interface Lod3Chunks { setChunksVisible(on: boolean): void }
export interface Lod3 {
  readonly mix: number;
  readonly chunksHidden: boolean;
  setOnWeight(fn: (m: number) => void): void;
  update(want: boolean, dt: number): void;
}

export function createLod3(shells: LodShellStage | null, chunks: Lod3Chunks | null): Lod3 {
  let mix = 0, shellMatW: (m: number) => void = () => {};
  return {
    get mix(): number { return mix; },
    get chunksHidden(): boolean { return mix >= 0.999; },
    setOnWeight(fn) { shellMatW = fn; },
    update(want, dt) {
      const before = mix;
      mix = Math.max(0, Math.min(1, mix + (want ? 1 : -1) * dt / 2));
      const e = mix * mix * (3 - 2 * mix);
      shells?.setVisible(mix > 0, e); shellMatW(mix);
      if (before < 0.999 && mix >= 0.999) chunks?.setChunksVisible(false);
      if (before >= 0.999 && mix < 0.999) chunks?.setChunksVisible(true);
    }
  };
}
