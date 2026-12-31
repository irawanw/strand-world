/* loadProgress.ts - the loading screen's percentage and how it is drawn.
 * Purpose: boot is four stages of very different length and most of them report nothing, so the
 *   bar estimates: it runs through a stage at that stage's usual pace, slows down before the stage's
 *   end and never reaches it by itself, and moves on when the stage really finishes.
 * Inputs: the stage index (loading.ts), seconds, a 2D canvas. Outputs: percent 0..100, the picture.
 * Invariants: percent never goes down; 100 only after stage DONE.
 * How to change safely: STAGES is measured on the 3060 (01-01: first frame 15-17 s, land 17-19 s,
 *   forest 45-51 s, end 48-52 s), endPct in step with the clock so the count is even; re-measure when the boot
 *   order changes. index.html counts stage 0 itself until the worker draws (data-end, data-s). */

/** What the player reads, where the stage ends on the bar (%), its usual length (s). */
export const STAGES = [
  { text: 'Loading terrain', endPct: 28, usualS: 15 },
  { text: 'Shaping the hills', endPct: 33, usualS: 3 },
  { text: 'Growing the forest', endPct: 96, usualS: 28 },
  { text: 'Almost ready', endPct: 99, usualS: 2 }
] as const;
/** The stage index that means "finished". */
export const DONE = STAGES.length;

/** Fastest catch-up when a stage ends early, percent per second: a bar that runs, not one that leaps. */
const CATCH_UP = 14;

export interface Progress { pct: number; stage: number; inStageS: number; fromPct: number }

/** `pct`: what index.html already shows (still in stage 0). */
export function newProgress(pct = 0): Progress {
  const s = STAGES[0];
  return { pct, stage: 0, inStageS: Math.min(1, pct / s.endPct) * s.usualS, fromPct: 0 };
}

/** Share of a stage after `u` of its usual time: even for 80 %, then ever slower towards 1. */
function share(u: number): number { return u < 0.8 ? u : 0.8 + 0.2 * (1 - Math.exp((0.8 - u) / 0.2)); }

/** Advance by dt seconds toward what `stage` allows. */
export function stepProgress(p: Progress, stage: number, dt: number): void {
  if (stage > p.stage) { p.stage = stage; p.inStageS = 0; p.fromPct = STAGES[stage - 1]!.endPct; }
  p.inStageS += dt;
  const s = STAGES[p.stage];
  const goal = s ? p.fromPct + (s.endPct - p.fromPct) * share(p.inStageS / s.usualS) : 100;
  // catch up smoothly after a stage ends early; the last stretch to 100 is quick
  const step = (goal - p.pct) * (1 - Math.exp(-dt * (s ? 4 : 12)));
  const next = p.pct + (s ? Math.min(step, CATCH_UP * dt) : step);
  p.pct = Math.max(p.pct, !s && next > 99.95 ? 100 : next);
}

/** The number (top right) and the bar (bottom), in CSS pixels; the canvas is `ratio` times larger. */
export function drawProgress(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  w: number, h: number, ratio: number, pct: number): void {
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#fff';
  ctx.font = '300 34px system-ui, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  // one fixed cell per digit, so the number does not shake while it counts
  const cell = ctx.measureText('0').width, text = `${pct.toFixed(2)}%`;
  let x = w;
  for (let i = text.length - 1; i >= 0; i--) {
    const c = text[i]!, cw = c >= '0' && c <= '9' ? cell : ctx.measureText(c).width;
    ctx.fillText(c, x - cw / 2, h - 20);
    x -= cw;
  }
  const bar = (len: number, fill: string | CanvasGradient): void => {
    if (len < 0.5) return;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(0, h - 6, len, 6, 3);
    ctx.fill();
  };
  bar(w, 'rgba(255,255,255,0.22)');
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, '#f2b632');
  g.addColorStop(1, '#ffe9a8');
  bar(w * pct / 100, g);
}
