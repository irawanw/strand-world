/* loading.ts - the loading screen: a picture of the world, one short line, a bar with its percent.
 * Purpose: tell the player, in player words, that the world is on its way.
 * Inputs: `stage(i)` (loadProgress STAGES; forward only), `pending(names)` for diagnosis only,
 *   `complete()` = count to 100 % and fade, `finish()` = remove.
 * Outputs: the `#loader` element; data-stage and data-pending on it for the tools.
 * Invariants: `finish()` is idempotent and removes the node *synchronously*, so `__STRAND.ready`
 *   never resolves with the overlay on screen (the shot harness photographs the frame right after).
 *   Everything after `finish()` is a no-op. `complete()` always settles, worker or not.
 * How to change safely: the markup and CSS live in index.html (they paint before the bundle runs);
 *   this file adopts them, or builds bare markup for tests and embeds. No technical words on screen:
 *   what boot waits for goes to data-pending. */
import { DONE, STAGES } from './loadProgress';

export interface LoadingScreen {
  stage(index: number): void;
  /** Names of the systems boot still waits for (data-pending, never shown). */
  pending(names: readonly string[]): void;
  complete(): Promise<void>;
  /** Remove the overlay. Idempotent. */
  finish(): void;
}

const MARKUP = '<div id="loaderText"></div><div id="loaderPct">0.00%</div><canvas id="loaderBar"></canvas>';
/** Longest wait for the count to 100 %, and the fade (index.html `#loader.out`), ms. */
const FULL_WAIT_MS = 900, FADE_MS = 450;

/** Hand the canvas to its worker; null where the browser cannot (the static 0.00% then stays). */
function startBar(canvas: HTMLCanvasElement | null, onDrawn: () => void, onFull: () => void): Worker | null {
  if (!canvas || typeof Worker === 'undefined' || typeof canvas.transferControlToOffscreen !== 'function') return null;
  const w = canvas.clientWidth, h = canvas.clientHeight, ratio = Math.min(2, devicePixelRatio || 1);
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const worker = new Worker(new URL('./loading.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent) => { if (e.data === 'full') onFull(); else onDrawn(); };
  const off = canvas.transferControlToOffscreen();
  worker.postMessage({ canvas: off, w, h, ratio }, [off]);
  return worker;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Adopt the markup from index.html, or build the same structure under `root`. */
export function attachLoadingScreen(root: HTMLElement): LoadingScreen {
  const doc = root.ownerDocument;
  let el = doc.getElementById('loader');
  if (!el) {
    el = doc.createElement('div');
    el.id = 'loader';
    el.innerHTML = MARKUP;
    root.appendChild(el);
  }
  const box = el, textEl = el.querySelector('#loaderText');
  let closed = false, at = -1, full = (): void => {};
  const isFull = new Promise<void>((r) => { full = r; });
  const worker = startBar(el.querySelector<HTMLCanvasElement>('#loaderBar'),
    () => el!.querySelector('#loaderPct')?.remove(), () => full());
  const stage = (index: number): void => {
    if (closed || index <= at) return;
    at = index;
    box.dataset.stage = String(index);
    const s = STAGES[index];
    if (s && textEl) textEl.textContent = s.text;
    worker?.postMessage({ stage: index });
  };
  stage(0);
  return {
    stage,
    pending(names): void { if (!closed) box.dataset.pending = names.join(', '); },
    async complete(): Promise<void> {
      if (closed) return;
      stage(DONE);
      if (!worker) return;
      await Promise.race([isFull, wait(FULL_WAIT_MS)]);
      box.classList.add('out');
      await wait(FADE_MS);
    },
    finish(): void {
      closed = true;
      worker?.terminate();
      box.remove();
    }
  };
}

type BootTask = readonly [string, Promise<unknown> | undefined];
const FIRST_FRAME = 'first frame', LAND = 'macro map';

/** The tasks `ready` waits for, by name. */
export function bootTasks(firstFrame: Promise<void>, macro: Promise<unknown>,
  systems: ReadonlyArray<{ name: string; ready?: Promise<void> }>): BootTask[] {
  return [[FIRST_FRAME, firstFrame], [LAND, macro], ...systems.map((s): BootTask => [s.name, s.ready])];
}

/** Wait for every boot task and move `loader` through its stages: first frame, land, everything
 *  else, then the final compile. Resolves like Promise.all. */
export function trackBoot(loader: LoadingScreen, tasks: readonly BootTask[]): Promise<unknown[]> {
  const pending = new Set(tasks.map(([n]) => n));
  const show = (): void => {
    loader.pending([...pending]);
    loader.stage(pending.size === 0 ? 3 : pending.has(FIRST_FRAME) ? 0 : pending.has(LAND) ? 1 : 2);
  };
  show();
  return Promise.all(tasks.map(([n, p]) => Promise.resolve(p).then((v) => { pending.delete(n); show(); return v; })));
}
