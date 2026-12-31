/* treelab_gpu.mjs - runs on the 3060: what the oak lab's frame actually costs, per view.
 * Purpose: L7's acceptance line is a MEASURED number - the triangles the near 3D leaves add
 *   and the GPU milliseconds they cost on a 3060, in the two views that sit inside the fade
 *   band (`leaf`, `trunkUp`) and the one that sits outside it (`full`). SwiftShader has no
 *   GPU timer, so this can only run on the real card; the page reports 0 ms anywhere else.
 * Method: the lab page wraps its single render call in the game's own GpuTimer (one query
 *   per frame, read back 3 frames late - see src/debug/gpuTimer.ts) and restarts the window
 *   on every setView, so the number read after N frames is the mean of those N frames on
 *   that view alone. `renderer.info.render.triangles` is read in the same window, so the
 *   triangle count is what the view really submitted, not what the geometry could draw.
 * Inputs: --views (comma list, default leaf,trunkUp,full), --frames (default 150),
 *   --query (extra URL query).
 * Output: one JSON line per view: {view, gpuMs, frames, tris, calls, leaves, leafTris}.
 * How to change safely: keep the settle before the window (a streaming camera measures
 *   streaming) and keep ONE query per frame - a query pair costs ANGLE a barrier of its own. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openTreelab, finishTreelab } from './lib/treelab.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const views = String(arg('views', 'leaf,trunkUp,full')).split(',');
const frames = Number(arg('frames', '150'));
const extra = String(arg('query', ''));
const W = 1600, H = 900;

const { site, browser, page, errors, tick } = await openTreelab({ root: here, extra, w: W, h: H });

for (const v of views) {
  await page.evaluate((n) => globalThis.window.__LAB.setView(n), v);
  for (let i = 0; i < 30; i++) await tick(); // settle: streams, textures, the first frames
  await page.evaluate(() => globalThis.window.__LAB.gpuReset());
  for (let i = 0; i < frames / 2; i++) await tick();
  console.log(JSON.stringify(await page.evaluate(() => globalThis.window.__LAB.gpuStats())));
}
const progs = await page.evaluate(() => globalThis.window.__LAB.programs());
console.log(`programs ${progs.total}, link-failed ${progs.failed}`);
process.exitCode = await finishTreelab(site, browser, errors, progs);
