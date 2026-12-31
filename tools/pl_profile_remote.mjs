/* pl_profile.mjs - review's measurement harness (not committed).
 * Per pose: converge, then 5 s of frame times (uncapped), then a 5 s CDP CPU profile,
 * aggregated by function self time. Usage: node tools/pl_profile.mjs pose1,pose2 [query] */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import fs from 'node:fs';
import { launchLocalChrome, navigateStrandPage, settle } from './lib/localChrome.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const poses = (process.argv[2] ?? 'walk_path').split(',');
const extra = process.argv[3] ?? '';
const CONVERGED =
  'window.__STRAND.info().holes === 0 && window.__STRAND.info().pending === 0 && ' +
  'window.__STRAND.info().inFlight === 0 && ' +
  // the grass field must have finished its fill (the ring walk reached
  // the edge of the draw disc). Without this the 5 s windows land mid-fill, which
  // is what read as ~940 atlas rows a second at a still camera.
  'window.__STRAND.info().grass.done === true';

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webp': 'image/webp', '.png': 'image/png', '.bin': 'application/octet-stream', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.ktx2': 'image/ktx2' };
const DIST = path.join(ROOT, 'dist');
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(DIST, p);
  fs.readFile(f, (e, b) => { if (e) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] ?? 'application/octet-stream' }); res.end(b); });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const server = { url: `http://127.0.0.1:${srv.address().port}/`, close: () => srv.close() };
const browser = await launchLocalChrome();
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080 });
  const cdp = await page.createCDPSession();
  if (process.env.PL_UCACHE === '1') await page.evaluateOnNewDocument(() => {
    const P = WebGL2RenderingContext.prototype;
    const cache = new WeakMap();
    let skipped = 0, sent = 0;
    for (const fn of ['uniform1fv', 'uniform2fv', 'uniform3fv', 'uniform4fv', 'uniform1iv']) {
      const orig = P[fn];
      P[fn] = function (loc, data, ...rest) {
        if (loc && data && rest.length === 0) {
          const prev = cache.get(loc);
          if (prev && prev.length === data.length) {
            let same = true;
            for (let i = 0; i < data.length; i++) if (prev[i] !== data[i]) { same = false; break; }
            if (same) { skipped++; return; }
          }
          cache.set(loc, Float32Array.from(data));
        }
        sent++;
        return orig.call(this, loc, data, ...rest);
      };
    }
    const tex = new Map();
    for (const fn of ['texSubImage2D', 'texImage2D']) {
      const o = P[fn];
      P[fn] = function (...a) {
        const k = `${fn} ${a.length > 6 ? a[4] + 'x' + a[5] : '?'} fmt=${a[a.length - 3]} type=${a[a.length - 2]} ${a[a.length - 1]?.constructor?.name}`;
        tex.set(k, (tex.get(k) ?? 0) + 1);
        return o.apply(this, a);
      };
    }
    window.__ucache = () => ({ skipped, sent, tex: [...tex.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6) });
  });
  for (const pose of poses) {
    await navigateStrandPage(page, {
      url: server.url,
      query: `seed=7&pose=${pose}&quality=high${extra}`
    });
    await settle(page, { expression: CONVERGED, timeout: 120000 });
    await new Promise((r) => setTimeout(r, 1500));
    // The frame profiler (?prof=1) keeps the slowest frames since load; snapshot
    // the frame numbers here so the list printed after the window can be told
    // apart from the boot hitches.
    const slowBefore = await page.evaluate(
      'JSON.stringify(window.__STRAND.info().slowFrames.map((f) => f.frame))'
    );
    const ft = await page.evaluate(() => new Promise((res) => {
      const d = []; let last = performance.now(); const end = last + 5000;
      const tick = (t) => { d.push(t - last); last = t; if (t < end) requestAnimationFrame(tick); else res(d); };
      requestAnimationFrame(tick);
    }));
    ft.sort((a, b) => a - b);
    const q = (p) => ft[Math.min(ft.length - 1, Math.floor(p * ft.length))].toFixed(1);
    const info = await page.evaluate(`(() => {
      const i = window.__STRAND.info();
      const g = i.grass;
      return JSON.stringify({
        calls: i.calls,
        triangles: i.triangles,
        drawn: i.drawn,
        camX: +i.camX.toFixed(1),
        camZ: +i.camZ.toFixed(1),
        grass: {
          patches: g.patches,
          drawn: g.drawn,
          atlas: g.atlasUsed,
          build: +g.buildsPerS.toFixed(1),
          ev: +g.evictionsPerS.toFixed(1),
          res: +g.resamplesPerS.toFixed(1),
          rb: +g.rebuildsPerS.toFixed(1),
          fr: g.frontier,
          stop: g.stop,
          upKB: +g.atlasUploadKB.toFixed(1),
          ms: +g.ms.toFixed(2),
          stopRing: g.stopRing,
          nearDone: g.nearDone
        },
        ocean: i.ocean
          ? {
              bakes: i.ocean.bakes,
              upd: i.ocean.updates,
              ms: +i.ocean.ms.toFixed(2),
              wind: +i.ocean.windMps.toFixed(2)
            }
          : null,
        worst: i.slowFrames[0] ? i.slowFrames[0].segments : null,
        slow: i.slowFrames.map((f) => ({ f: f.frame, t: f.totalMs, top: f.top.join(' ') }))
      });
    })()`);
    const uc = await page.evaluate('window.__ucache ? JSON.stringify(window.__ucache()) : ""');
    console.log(
      `\n=== ${pose} ucache=${uc}${extra}: frames=${ft.length} p50=${q(0.5)} p95=${q(0.95)} ` +
        `p99=${q(0.99)} ms  info=${info}\n  slowFrames before window=${slowBefore}`
    );
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
    await new Promise((r) => setTimeout(r, 5000));
    const { profile } = await cdp.send('Profiler.stop');
    const dt = profile.timeDeltas; const self = new Map();
    const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    for (let i = 0; i < profile.samples.length; i++) {
      const n = byId.get(profile.samples[i]); const cf = n.callFrame;
      const key = `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()}:${cf.lineNumber}`;
      self.set(key, (self.get(key) ?? 0) + (dt[i] ?? 0) / 1000);
    }
    const parent = new Map(); for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
    const callers = new Map();
    for (let i = 0; i < profile.samples.length; i++) {
      let n = byId.get(profile.samples[i]);
      if (!['texSubImage2D', 'getParameters', 'texImage2D', 'texImage3D', 'texSubImage3D'].includes(n.callFrame.functionName)) continue;
      const chain = []; let id = n.id;
      for (let k = 0; k < 9 && id !== undefined; k++) { const c = byId.get(id).callFrame; chain.push(`${c.functionName || '(anon)'}:${c.lineNumber}`); id = parent.get(id); }
      const key = chain.join(' < ');
      callers.set(key, (callers.get(key) ?? 0) + (dt[i] ?? 0) / 1000);
    }
    [...callers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).forEach(([k, v]) => console.log(`  CALLER ${(v / 5).toFixed(1)} ms/s ${k}`));
    const total = [...self.values()].reduce((a, b) => a + b, 0);
    const idle = (self.get('(idle) :-1') ?? 0) + (self.get('(program) :-1') ?? 0);
    console.log(`cpu sampled ${total.toFixed(0)} ms, idle+program ${idle.toFixed(0)} ms, gc ${(self.get('(garbage collector) :-1') ?? 0).toFixed(0)} ms`);
    [...self.entries()].filter(([k]) => !k.startsWith('(idle)')).sort((a, b) => b[1] - a[1]).slice(0, 18)
      .forEach(([k, v]) => console.log(`  ${(v / 5).toFixed(2).padStart(7)} ms/s  ${k}`));
  }
} finally {
  await browser.close(); server.close?.();
}
