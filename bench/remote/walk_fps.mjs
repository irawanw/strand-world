/* eslint-disable no-undef -- every arrow function handed to p.evaluate() is serialized
 * and runs in the PAGE, where window, performance and requestAnimationFrame exist. The
 * Node half of this file (puppeteer, process.argv) is still linted normally. */
// walk_fps.mjs - REAL-INPUT fps: load a URL like a player, click, hold W, time every rAF frame (env WALK=0 still, UNCAP=1, GPU=1 adds the bench=1 gpuReport).
// TE3 (planner 13:52: "use walk_fps WITHOUT bench=1 audits"): with NO url the script
// serves the dist/ it was shipped next to and walks the gate cam itself, so a before|after
// pair measures THIS build, not whatever is deployed, and the query carries no `bench=1` -
// the seam/alias audits that finding 2 measured at a quarter of the main thread.
// PT.13 CP1: `DIST=<dir>` serves another build (default: dist/ next to this script) and
// `BASE=/x10pre/` strips the deployed base prefix from its URLs; `FLY=1` makes sure the
// player is in fly mode (the fly pose already boots there - the probe verifies instead of
// blindly toggling it off) and then holds W; the row carries p99 and the hitch counts
// h33/h50/h100 (frames over 33.3/50/100 ms) plus the ground system's `window.__GP`.
// Args: positional `12 '<url>'` (the old form) or `--secs 12 --url <u>`; `--out <dir>` is
// accepted and ignored (the shared ship helper appends it).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { chromeArgs } from './chrome-flags.mjs';
import { startStaticServer } from './lib/harness.mjs';
const raw = process.argv.slice(2);
const flag = (n, d) => { const i = raw.indexOf(n); return i >= 0 ? raw[i + 1] : d; };
// A positional scan must skip the value of EVERY flag, or `--q ezLod=0` reads as a URL
// (that is what the first two TE3 A/B runs did: p.goto('ezLod=0') -> ProtocolError).
const VALUE_FLAGS = ['--url', '--out', '--q', '--secs'];
const bare = raw.filter((a, i) => !a.startsWith('--') && !(i > 0 && VALUE_FLAGS.includes(raw[i - 1])));
const secs = flag('--secs', bare[0] ?? '12');
const given = flag('--url', '') || bare[1] || '';
/* --q appends the arm's extra query WITHOUT its own `&`: an ampersand in the remote
 * argv survives one shell layer and backgrounds the command in the next (the first TE3
 * A/B died exactly that way - a CDP ProtocolError the moment ssh returned). */
const LOCAL_Q = `seed=7&pose=${flag('--pose', 'c1')}&real=1&quality=high` +
  (flag('--q', '') ? `&${flag('--q', '')}` : '');
const BASE = process.env.BASE ?? '';
const server = given ? null : await startStaticServer({
  root: process.env.DIST || path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist'),
  strip: BASE
});
const urls = given ? [given] : [`${server.url.replace(/\/$/, '')}${BASE || '/'}?${LOCAL_Q}`];
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true,
  // TE3: a 12 s uncapped walk has frames long enough to trip the default 180 s CDP
  // timeout on a cold boot (seen as ProtocolError on the box); the walk is the point.
  protocolTimeout: 600_000,
  // Uncapped unless UNCAP=0: a vsync cap hides the difference a before|after pair is
// meant to show (the frame is under 60 fps exactly when the difference matters).
// GPU_MODE=webgpu measures the backend the shipped app actually renders with
// (the WebGL fallback is a different renderer, not the row the user sees).
args: [...chromeArgs(process.env.GPU_MODE === 'webgpu' ? 'webgpu' : 'webgl',
  { angle: process.env.ANGLE || 'gl-egl', uncapped: process.env.UNCAP !== '0' })] });
try {
  for (const u of urls) {
    const p = await b.newPage();
    let logs = 0, errs = 0; const samples = {};
    p.on('console', (m) => { logs++; if (m.type() === 'error' || m.type() === 'warning') errs++; const k = m.text().slice(0, 90); samples[k] = (samples[k] || 0) + 1; });
    p.on('pageerror', () => errs++);
    await p.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
    await p.goto(u, { waitUntil: 'domcontentloaded', timeout: 20000 });
    // a cold boot on the shared 3060 (WebGL2 path, other tenants) can pass 40 s
    await p.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 3000));
    const l0 = logs;
    const m0 = await p.metrics(); // P3f: main-thread task seconds, so an arm can be quoted in ms and not only fps
    await p.evaluate(() => {
      window.__dts = [];
      /* TE3 tried to sample what each frame DREW here (`__STRAND.info()` per frame, to
       * quote triangles next to fps). Measured and reverted: on the 3060 that hook took
       * the walk from 58 fps to 9.7 fps and cpuMs from 15 to 107 - the report is not a
       * free read - and `info().triangles` came back as 2, because it is captured after
       * the renderer's per-pass reset, not as a frame total. The per-instance per-bucket
       * triangle cost therefore comes from tools/te3_lod_probe.mjs (the geometry's own
       * index count), which costs no frames to measure. */
      let t = performance.now();
      const f = (n) => { window.__dts.push(n - t); t = n; requestAnimationFrame(f); };
      requestAnimationFrame(f);
    });
    await p.mouse.click(960, 540);
    // PT.13 CP1: fly mode verified, never toggled blind - the fly pose boots in fly.
    let fly = false;
    if (process.env.FLY === '1') {
      await p.keyboard.press('KeyF');
      await new Promise((r) => setTimeout(r, 500));
      fly = await p.evaluate(() => window.__PLAYER_FLY === true);
      if (!fly) {
        await p.keyboard.press('KeyF');
        await new Promise((r) => setTimeout(r, 500));
        fly = await p.evaluate(() => window.__PLAYER_FLY === true);
      }
    }
    if (process.env.WALK !== '0') await p.keyboard.down('KeyW');
    await new Promise((r) => setTimeout(r, Number(secs) * 1000));
    await p.keyboard.up('KeyW');
    const d = await p.evaluate(() => {
      const a = window.__dts.slice(2).sort((x, y) => x - y);
      const s = a.reduce((x, y) => x + y, 0);
      // PT.13 CP1: hitch counts, not just percentiles - a remount spike is 1-2 frames.
      let h33 = 0, h50 = 0, h100 = 0;
      for (const v of a) { if (v > 33.3) h33++; if (v > 50) h50++; if (v > 100) h100++; }
      return { n: a.length, fps: (a.length / s * 1000).toFixed(1),
        p50: a[Math.floor(a.length * 0.5)].toFixed(1), p95: a[Math.floor(a.length * 0.95)].toFixed(1),
        p99: a[Math.floor(a.length * 0.99)].toFixed(1), max: a[a.length - 1].toFixed(1),
        h33, h50, h100, heapMB: (performance.memory?.usedJSHeapSize / 1e6 || 0).toFixed(0),
        cpuMs: (window.__HAB?.stats?.().cpuMs ?? 0).toFixed(1), };
    });
    const gpStat = await p.evaluate(() => window.__GP ?? null);
    const m1 = await p.metrics();
    const mainMs = +(((m1.TaskDuration - m0.TaskDuration) / Math.max(1, d.n)) * 1000).toFixed(2);
    let gpu = null; if (process.env.GPU === '1') { await p.evaluate(() => window.__STRAND.resetGpu?.()); await new Promise((r) => setTimeout(r, 2500)); gpu = await p.evaluate(() => { const g = window.__STRAND.gpuReport?.(); const s = g?.segments || {}; return Object.fromEntries(Object.entries(s).filter(([_k, v]) => typeof v === 'number' && v > 0.3).map(([k, v]) => [k, +v.toFixed(2)])); }); }
    console.log(JSON.stringify({ u: u.slice(-40), ...d, mainMs, gpu, fly, gp: gpStat, consoleDuringWalk: logs - l0, errsTotal: errs }));
    const top = Object.entries(samples).sort((a, b) => b[1] - a[1]).slice(0, 4); console.log('  top console:', JSON.stringify(top));
    await p.close();
  }
} finally { await b.close(); await server?.close(); }
