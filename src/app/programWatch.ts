/* programWatch.ts - count GL programs compiled after the boot preload.
 *
 * The loading screen ends only after every program the world can draw has
 * compiled (render/shaderPreload.ts). Any program created later is a mid-flight
 * compile hitch; the flight gate is 0. info().programsAfterBoot reports the
 * count and up to 40 cache keys, so the culprit can be named. */
import type * as THREE from 'three';

export class ProgramWatch {
  /** programs resident when the preload finished (0 = not finished yet) */
  baseline = 0;
  private last = 0;
  readonly afterBoot = { count: 0, keys: [] as string[] };

  /** Call once when the boot preload finished. */
  markBoot(renderer: THREE.WebGLRenderer): void {
    this.baseline = renderer.info.programs?.length ?? 0;
    this.last = this.baseline;
  }

  /** One cheap length check per frame; records new programs' keys. */
  watch(renderer: THREE.WebGLRenderer): void {
    if (this.baseline <= 0) return;
    const progs = renderer.info.programs;
    if (progs === null) return; // WebGPU-typed info: nothing to count
    const n = progs.length;
    if (n <= this.last) return;
    for (let i = this.last; i < n && this.afterBoot.keys.length < 40; i++) {
      this.afterBoot.keys.push(progs[i]!.cacheKey.slice(0, 72));
    }
    this.afterBoot.count = n - this.baseline;
    this.last = n;
  }
}
