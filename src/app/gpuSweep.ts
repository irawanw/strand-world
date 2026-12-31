/* gpuSweep.ts - price each system's share of the main scene draw (bench only).
 *
 * The main scene draw is ONE renderer.render call, so a system inside it is
 * priced by REMOVING it for a window of frames and reading the GPU query of
 * those frames (`main:<system>` vs `main`). The controller cycles through
 * none + every system that answers benchHide, `perFrames` frames each, and
 * records main-pass draw calls per state (a state whose calls did not drop hid
 * nothing, and its ms delta would be a lie). */
import type { System } from './systems';
import type { PassTimer } from '../debug/passTimer';

interface SweepState {
  names: string[];
  perFrames: number;
  index: number;
  left: number;
}

export class GpuSweepController {
  private sweep: SweepState | null = null;
  private hidden = 'none';
  private calls: Record<string, { sum: number; n: number }> = {};

  constructor(private readonly systems: System[], private readonly timer: PassTimer | null) {}

  get running(): boolean {
    return this.sweep !== null;
  }

  /** This frame's main-draw query name. */
  mainSegment(): string {
    return this.hidden === 'none' ? 'main' : `main:${this.hidden}`;
  }

  /** Start: returns the state list ('none' = baseline), [] without a timer. */
  start(perFrames: number): string[] {
    if (this.timer === null) return [];
    const names = this.systems.filter((s) => s.benchHide !== undefined).map((s) => s.name);
    this.timer.reset();
    // one query per frame: only the main draw's span is needed
    this.timer.setFilter((n) => n === 'main' || n.startsWith('main:'));
    this.calls = {};
    this.sweep = { names: ['none', ...names], perFrames: Math.max(2, Math.trunc(perFrames)), index: 0, left: 1 };
    this.applyHide('none');
    return this.sweep.names;
  }

  stop(): void {
    this.sweep = null;
    this.timer?.setFilter(null);
    this.applyHide('none');
  }

  resetCalls(): void {
    this.calls = {};
  }

  /** Advance one frame (call before the main draw). */
  tick(): void {
    const s = this.sweep;
    if (s === null) return;
    if (--s.left > 0) return;
    s.left = s.perFrames;
    s.index = (s.index + 1) % s.names.length;
    this.applyHide(s.names[s.index]!);
  }

  /** Record this frame's main-pass draw calls under the current state. */
  recordCalls(calls: number): void {
    if (this.sweep === null) return;
    const acc = (this.calls[this.hidden] ??= { sum: 0, n: 0 });
    acc.sum += calls;
    acc.n++;
  }

  /** mean draw calls per hide state */
  meanCalls(): Record<string, number> {
    return Object.fromEntries(Object.entries(this.calls).map(([k, v]) => [k, Math.round(v.sum / v.n)]));
  }

  private applyHide(name: string): void {
    this.hidden = name;
    for (const s of this.systems) s.benchHide?.(s.name === name);
  }
}
