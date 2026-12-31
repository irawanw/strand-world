/* grassChurn.ts - how much work the grass patch stream does, per second.
 *
 * Every way the patch set can do work is counted: builds (a patch sampled and
 * written), evictions (the camera left it), resamples (the layer means moved,
 * so every cached block was dropped), rebuilds (rebuild passes), the reasons a
 * ring walk stopped, and the frontier (uncached cells in range at the last
 * walk). A still, settled field must read 0 0 0 0 / none / 0; golden.mjs and
 * the bench wait for exactly that before shooting. Published in info().grass. */
import type { Params } from '../../app/params';

interface Counts {
  builds: number;
  evictions: number;
  resamples: number;
  rebuilds: number;
}
const zero = (): Counts => ({ builds: 0, evictions: 0, resamples: 0, rebuilds: 0 });

export class ChurnMeter {
  count: Counts = zero();
  stop = { budget: 0, atlas: 0, allocate: 0 };
  frontier = 0;
  private windowMs = 0;
  private perS: Counts = zero();
  private stopText = 'none';

  /** Roll the 1 s window. Returns true on the frame a window closes. */
  roll(nowMs: number): boolean {
    if (this.windowMs === 0) this.windowMs = nowMs;
    const winS = (nowMs - this.windowMs) / 1000;
    if (winS < 1) return false;
    const c = this.count;
    this.perS = {
      builds: c.builds / winS,
      evictions: c.evictions / winS,
      resamples: c.resamples / winS,
      rebuilds: c.rebuilds / winS
    };
    this.stopText =
      `budget=${(this.stop.budget / winS).toFixed(1)}/s ` +
      `atlas=${(this.stop.atlas / winS).toFixed(1)}/s ` +
      `allocate=${(this.stop.allocate / winS).toFixed(1)}/s`;
    this.count = zero();
    this.stop = { budget: 0, atlas: 0, allocate: 0 };
    this.windowMs = nowMs;
    return true;
  }

  publish(g: Params['grass']): void {
    g.buildsPerS = this.perS.builds;
    g.evictionsPerS = this.perS.evictions;
    g.resamplesPerS = this.perS.resamples;
    g.rebuildsPerS = this.perS.rebuilds;
    g.frontier = this.frontier;
    g.stop = this.stopText;
  }
}
