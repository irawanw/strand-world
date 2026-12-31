/* simClock.ts - the fixed-step simulation counter and the harness hold.
 *
 * Purpose: count fixed simulation steps and let a harness freeze the world at
 * an EXACT step, so two runs of one build capture the same animation phase
 * (wind, sway, clouds). golden.mjs depends on this for 0-pixel diffs.
 * Invariants: while held (hold > 0 and reached), `step()` is a no-op; holdAt and
 * freezeNow pin U.uTime to steps x FIXED_DT, because the shaders' time uniform
 * otherwise carries the live phase that differs per run. A pose change must
 * release the hold (a teleport makes any frozen cover stale). */
import { FIXED_DT } from '../core/loop';
import { U } from '../render/shared/uniforms';

export class SimClock {
  /** fixed steps since boot */
  steps = 0;
  /** when > 0 and reached, step() does nothing */
  hold = 0;

  /** @param advance runs one fixed step of every system */
  constructor(private readonly advance: (dt: number) => void) {}

  /** One fixed step, unless held. */
  step(dt: number): void {
    if (this.hold > 0 && this.steps >= this.hold) return;
    this.steps++;
    this.advance(dt);
  }

  /** Run synchronously until `steps` (never rewinds). */
  stepTo(steps: number): void {
    while (this.steps < steps) this.step(FIXED_DT);
  }

  /** Run to `steps`, then freeze there with the time uniform pinned. */
  holdAt(steps: number): void {
    this.hold = steps;
    while (this.steps < steps) this.step(FIXED_DT);
    U.uTime.value = this.steps * FIXED_DT;
  }

  /** Freeze at the current step, time uniform pinned. */
  freezeNow(): void {
    this.hold = this.steps;
    U.uTime.value = this.steps * FIXED_DT;
  }

  release(): void {
    this.hold = 0;
  }
}
