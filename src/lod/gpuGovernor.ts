/* gpuGovernor.ts - the ONE screen-error scale shared by every vegetation family (H).
 * Purpose: turn the last N frame times into a single multiplier on the pixel-rule
 *   threshold tau. Over the frame budget the scale shrinks (coarser levels, less fill);
 *   under it the scale recovers slowly, so a cheap frame never causes a detail spike.
 * Inputs: a frame time in ms each update; a cap in ms (25 = 40 fps).
 * Outputs: a value in [min, 1] that every kind's level choice multiplies its error by.
 * Invariants: pure update rule (reused from budgetScale.nextScale), deterministic, no
 *   state outside the instance; the rolling median ignores single-frame spikes.
 * How to change safely: tune the config here, never at a call site; keep the dead band
 *   or the scale will oscillate on a frame that sits exactly at the cap. */
import { nextScale, type BudgetScaleCfg } from './budgetScale';

export interface GovernorCfg extends BudgetScaleCfg {
  /** frame-time samples in the rolling window */
  window: number;
  /** frame budget in ms (25 = 40 fps) */
  capMs: number;
}

export const GPU_GOVERNOR_V1: GovernorCfg = {
  capMs: 25,
  high: 0.9,
  low: 0.75,
  shrink: 0.97,
  grow: 0.004,
  min: 0.25,
  marginCells: 1,
  window: 30
};

/** Median of a small window: one long frame (a tile stream) cannot move the scale. */
function median(samples: readonly number[]): number {
  if (!samples.length) return 0;
  const s = [...samples].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export class GpuGovernor {
  private readonly samples: number[] = [];
  private scale = 1;

  constructor(private readonly cfg: GovernorCfg = GPU_GOVERNOR_V1) {}

  /** Feed one frame's time (ms). Returns the new tau scale. */
  update(frameMs: number): number {
    if (!Number.isFinite(frameMs) || frameMs <= 0) return this.scale;
    this.samples.push(frameMs);
    if (this.samples.length > this.cfg.window) this.samples.shift();
    if (this.samples.length < Math.min(6, this.cfg.window)) return this.scale;
    const used = median(this.samples);
    this.scale = nextScale(this.scale, used, this.cfg.capMs, this.cfg);
    return this.scale;
  }

  get value(): number { return this.scale; }
  get usedMs(): number { return median(this.samples); }

  reset(): void { this.samples.length = 0; this.scale = 1; }
}
