/* loading.worker.ts - draws the loading bar and number off the main thread.
 * Purpose: boot blocks the page for seconds at a time; a bar drawn here keeps counting.
 * Inputs: { canvas, w, h, ratio, pct, at } once (the percent on the page and when it was read, epoch
 *   ms: the count goes on from there), then { stage }. Outputs: 'drawn' after the first picture,
 *   'full' once 100 % is on screen.
 * Invariants: owns the canvas; loading.ts terminates it.
 * How to change safely: the pace and the picture live in loadProgress.ts. */
import { DONE, drawProgress, newProgress, stepProgress } from './loadProgress';

interface Start { canvas: OffscreenCanvas; w: number; h: number; ratio: number; pct: number; at: number }
const scope = self as unknown as { postMessage(m: string): void; onmessage: ((e: MessageEvent) => void) | null };
let stage = 0;

function run({ canvas, w, h, ratio, pct, at }: Start): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const p = newProgress(pct);
  for (let s = Math.min(3, (performance.timeOrigin + performance.now() - at) / 1000); s > 0; s -= 0.05) stepProgress(p, stage, Math.min(s, 0.05));
  let last = performance.now(), first = true;
  const frame = (): void => {
    const now = performance.now();
    stepProgress(p, stage, Math.min(0.1, (now - last) / 1000));
    last = now;
    drawProgress(ctx, w, h, ratio, p.pct);
    if (first) { first = false; scope.postMessage('drawn'); }
    if (stage === DONE && p.pct === 100) scope.postMessage('full'); else requestAnimationFrame(frame);
  };
  frame();
}

scope.onmessage = (e): void => {
  const m = e.data as Start | { stage: number };
  if ('canvas' in m) run(m); else stage = m.stage;
};
