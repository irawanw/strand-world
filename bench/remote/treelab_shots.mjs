/* global requestAnimationFrame */  // the frame sampler below runs in the PAGE, not in Node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openTreelab, finishTreelab } from './lib/treelab.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2];
const extra = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : '';
const pair = process.argv.includes('--pair');
/* SC2e BISECT (planner 09:28): one view per run, so a toggle sweep costs seconds and not minutes. */
const oi = process.argv.indexOf('--only');
const only = oi >= 0 ? process.argv[oi + 1] : '';
const W = 1600, H = 900;
fs.mkdirSync(out, { recursive: true });
const { site, browser, page, errors, tick } = await openTreelab({ root: here, extra, w: W, h: H });
const boot = await page.evaluate(() => globalThis.window.__LAB.info());
console.log('info', JSON.stringify(boot));
console.log(`boot stageReady ${boot.stageReadyMs ?? 0} ms  firstFrame ${boot.firstFrameMs ?? 0} ms  heap ${boot.heapMB ?? 0} MB`);
const views = await page.evaluate(() => globalThis.window.__LAB.views);
for (const v of views.filter((v) => !only || v === only)) {
  await page.evaluate((n) => globalThis.window.__LAB.setView(n), v);
  if (extra.includes('settle=1')) await new Promise((r) => setTimeout(r, 2500)); // L3: let a 2 s fade finish
  await tick();
  await new Promise((r) => setTimeout(r, 300));
  fs.writeFileSync(path.join(out, `${v}.png`), await page.screenshot({ type: 'png' }));
  if (pair) {
    await page.evaluate(() => globalThis.window.__LAB.setLeaves(false));
    await tick();
    fs.writeFileSync(path.join(out, `${v}_noleaf.png`), await page.screenshot({ type: 'png' }));
    await page.evaluate(() => globalThis.window.__LAB.setLeaves(true));
  }
  // SC2b: what this view costs per frame. The shot Chrome runs with --disable-frame-rate-limit, so
  // the rAF deltas are the real cost of a frame, and __LAB.gpuStats() is the GPU's share of them
  // (0 on SwiftShader, which has no timer query). A bark round must show it added nothing here.
  // gpuStats is a mean SINCE THE LAST gpuReset, so reset here or every view reports the whole run.
  await page.evaluate(() => globalThis.window.__LAB.gpuReset());
  const ms = await page.evaluate(() => new Promise((res) => {
    const d = []; let last = performance.now(), n = 0;
    const step = () => {
      const now = performance.now(); d.push(now - last); last = now;
      if (++n < 40) requestAnimationFrame(step); else res(d.slice(8));
    };
    requestAnimationFrame(step);
  }));
  ms.sort((a, b) => a - b);
  const g = await page.evaluate(() => globalThis.window.__LAB.gpuStats());
  const pt = await page.evaluate(() => globalThis.window.__LAB.partTris());
  console.log(`frame ${v} p50 ${ms[Math.floor(ms.length / 2)].toFixed(2)} ms  gpu ${g.gpuMs.toFixed(2)} ms  tris ${g.tris}  wood ${pt.wood}  leaf ${pt.leaf}  shell ${pt.shell}  caster ${pt.caster}  calls ${g.calls}  meshes ${pt.meshes}  shadowFrustum ${g.shadowFrustum}`);
  console.log('shot', v);
}
const progs = await page.evaluate(() => globalThis.window.__LAB.programs());
console.log(`programs ${progs.total}, link-failed ${progs.failed}`);
console.log(`console errors ${errors.length}`);
process.exitCode = await finishTreelab(site, browser, errors, progs);
