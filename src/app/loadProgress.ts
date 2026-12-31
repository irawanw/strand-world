/* loadProgress.ts - the loading screen's percentage and how it is drawn.
 * Purpose: boot is four stages of very different length and most of them report nothing, so the
 *   bar estimates: it glides through a stage at that stage's usual pace, never reaches the stage's
 *   end by itself, and moves on when the stage really finishes.
 * Inputs: the stage index (loading.ts), seconds, a 2D canvas. Outputs: percent 0..100, the picture.
 * Invariants: percent never goes down; 100 only after stage DONE.
 * How to change safely: STAGES is measured on the 3060 (12-31: first frame 18 s, land 22 s,
 *   forest 46 s, end 49 s); re-measure when the boot order changes. Runs in a worker and on the page. */

/** What the player reads, where the stage ends on the bar (%), its usual length (s). */
export const STAGES = [
  { text: 'Loading terrain', endPct: 38, usualS: 16 },
  { text: 'Shaping the hills', endPct: 48, usualS: 4 },
  { text: 'Growing the forest', endPct: 93, usualS: 23 },
  { text: 'Almost ready', endPct: 99, usualS: 4 }
] as const;
/** The stage index that means "finished". */
export const DONE = STAGES.length;

export interface Progress { pct: number; stage: number; inStageS: number; fromPct: number }

export function newProgress(): Progress { return { pct: 0, stage: 0, inStageS: 0, fromPct: 0 }; }

/** Advance by dt seconds toward what `stage` allows. */
export function stepProgress(p: Progress, stage: number, dt: number): void {
  if (stage > p.stage) { p.stage = stage; p.inStageS = 0; p.fromPct = STAGES[stage - 1]!.endPct; }
  p.inStageS += dt;
  const s = STAGES[p.stage];
  const goal = s ? p.fromPct + (s.endPct - p.fromPct) * (1 - Math.exp(-1.6 * p.inStageS / s.usualS)) : 100;
  // catch up smoothly after a stage ends early; the last stretch to 100 is quick
  const next = p.pct + (goal - p.pct) * (1 - Math.exp(-dt * (s ? 2.5 : 12)));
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
