/* loop.ts - frame driver: fixed 60 Hz simulation steps + interpolated render.
 * Purpose: physics/player/growth must not depend on display rate, and shots
 * (headless SwiftShader, variable frame times) must match interactive runs -
 * what a fixed accumulator gives; render gets the leftover fraction to
 * interpolate camera/animation.
 * Invariants: at most MAX_CATCHUP steps per frame, then the accumulator is
 * dropped (late frames skip simulation rather than spiralling); `simulate`
 * always receives exactly FIXED_DT.
 * How to change safely: FIXED_DT is a world-visible constant (player tuning
 * assumes it); bus 'frame' emission must stay after render. */
import type { Bus } from './events';

export const FIXED_DT = 1 / 60;
const MAX_CATCHUP = 5;

export interface LoopHooks {
  simulate(dt: number): void;
  /** alpha in [0,1): fraction of a step still pending until the next simulate. */
  render(alpha: number): void;
  bus?: Bus;
}

export interface Loop {
  stop(): void;
}

export function startLoop(hooks: LoopHooks): Loop {
  let last = performance.now();
  let acc = 0;
  let raf = 0;
  let running = true;

  const frame = (now: number): void => {
    if (!running) return;
    const dt = Math.max(0, (now - last) / 1000);
    last = now;
    acc += dt;
    let steps = 0;
    while (acc >= FIXED_DT && steps < MAX_CATCHUP) {
      hooks.simulate(FIXED_DT);
      acc -= FIXED_DT;
      steps++;
    }
    if (steps === MAX_CATCHUP) acc = 0;
    hooks.render(acc / FIXED_DT);
    hooks.bus?.emit('frame', { dt, time: now / 1000 });
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return {
    stop() {
      running = false;
      cancelAnimationFrame(raf);
    }
  };
}
