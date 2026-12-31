/* fastshot.mjs — fast plates on the 3060: one warm Chrome, local dist, many cams.
 * Purpose: the old probes took ~50-60 s per plate (fresh profile = cold HTTP cache AND
 * cold Dawn/ANGLE shader cache, the site fetched over the internet, a fixed 12 s
 * settle, one Chrome launch per cam). This one:
 *   1. serves dist-fast/ from this box on a FIXED port (stable origin = cache hits),
 *   2. launches Chrome with a PERSISTENT profile (~/strand-bench/profile-fastshot),
 *      so the second run reuses the GPU pipeline cache and HTTP cache,
 *   3. waits for a READY signal (loader gone, then terrain pending==0 && inFlight==0
 *      for `--stable` consecutive frames), not a fixed sleep,
 *   4. shoots every cam in ONE boot via __STRAND.setPose (teleport), re-waiting ready.
 * Usage: node fastshot.mjs --out shots/<dir> --query 'seed=7' \
 *          --cams 'start=coast_forest;meadow=-2638.2,-4731.5,650.5,2.0223,0.0675,8.40'
 *        [--base /x10pre/] [--w 1920 --h 1080] [--stable 20] [--maxReadyMs 25000]
 *        [--url https://...]  (a full URL instead of the local dist; no cache-origin win)
 * Cam spec: a pose name (src/app/poses.ts) or the ?cam= six numbers x,z,y,yaw,pitch,hours.
 * Outputs: <out>/<name>.png per cam; stdout last line = one JSON row with the timings.
 * Invariants: ONE Chrome, closed in finally; GPU flags only from chrome-flags.mjs; the
 *   profile dir is used only under the GPU lock (two Chromes cannot share a profile);
 *   never kills any other Chrome.
 * How to change safely: timing fields are additive; keep the first cam's boot path equal
 *   to a normal page load (the cam goes in the URL), only later cams teleport. */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { chromeArgs } from './chrome-flags.mjs';
import { savePng } from './lib/capture.mjs';
import { flag as flagOf } from './lib/args.mjs';

const flag = (n, d) => flagOf(process.argv.slice(2), n, d);

const OUT = flag('out', 'shots/fast');
const QUERY = flag('query', 'seed=7');
const BASE = flag('base', '/x10pre/');
const URL0 = flag('url', '');
const W = Number(flag('w', '1920')), H = Number(flag('h', '1080'));
const STABLE = Number(flag('stable', '20'));
const MAX_READY = Number(flag('maxReadyMs', '25000'));
const GREP = flag('grep', '') ? new RegExp(flag('grep', '')) : null;
const PORT = Number(flag('port', '18731'));
const DIST = path.join(os.homedir(), 'strand-bench', 'dist-fast');
const PROFILE = path.join(os.homedir(), 'strand-bench', 'profile-fastshot');
const cams = flag('cams', 'start=coast_forest').split(';').filter(Boolean).map((s) => {
  const [name, spec] = s.split('=');
  return { name, spec };
});

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp',
  '.wasm': 'application/wasm', '.bin': 'application/octet-stream', '.txt': 'text/plain'
};

/** The deployed site's headers (COOP/COEP for the world workers' SharedArrayBuffer)
 * plus an ETag, so a warm profile revalidates with 304 instead of re-downloading. */
function serve() {
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel.startsWith(BASE)) rel = '/' + rel.slice(BASE.length);
    const file = path.join(DIST, rel === '/' ? 'index.html' : rel);
    let st = null;
    try { st = fs.statSync(file); } catch { /* 404 */ }
    if (!st || !st.isFile()) { res.writeHead(404).end('nf'); return; }
    const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const hdr = {
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'no-cache', etag
    };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, hdr).end(); return; }
    res.writeHead(200, { ...hdr, 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' })
      .end(fs.readFileSync(file));
  });
  return new Promise((r) => server.listen(PORT, '127.0.0.1', () => r(server)));
}

/** A cam spec -> URL params for the first (booted) cam, or a Pose for a teleport. */
function camQuery(spec) {
  return /^[a-z_0-9]+$/i.test(spec) ? `pose=${spec}` : `cam=${spec}`;
}
function camPose(spec) {
  if (/^[a-z_0-9]+$/i.test(spec)) return spec;
  const [x, z, y, yaw, pitch, h] = spec.split(',').map(Number);
  return { x, z, y, yaw, pitch, timeOfDay: h / 24 };
}

/** Ready = terrain has nothing pending or in flight for STABLE consecutive frames. */
async function waitReady(page, minMs) {
  return page.evaluate(async (stable, maxMs, min) => {
    const t0 = performance.now();
    let ok = 0;
    const raf = () => new Promise((r) => globalThis.requestAnimationFrame(r));
    while (performance.now() - t0 < maxMs) {
      await raf();
      const i = globalThis.window.__STRAND.info();
      const idle = (i.pending ?? 0) === 0 && (i.inFlight ?? 0) === 0;
      ok = idle ? ok + 1 : 0;
      if (ok >= stable && performance.now() - t0 >= min) return { ms: Math.round(performance.now() - t0), timedOut: false };
    }
    return { ms: Math.round(performance.now() - t0), timedOut: true };
  }, STABLE, MAX_READY, minMs);
}

/** Boot main-thread profile: self time per function (bottom-up), top 25. */
function printProfile(prof) {
  const byId = new Map(prof.nodes.map((n) => [n.id, n]));
  const self = new Map();
  for (let i = 0; i < prof.samples.length; i++) {
    const n = byId.get(prof.samples[i]);
    const cf = n.callFrame;
    const key = `${cf.functionName || '(anon)'} ${String(cf.url).split("/").pop()}:${cf.lineNumber + 1}:${cf.columnNumber}`;
    self.set(key, (self.get(key) ?? 0) + (prof.timeDeltas[i] ?? 0) / 1000);
  }
  const total = [...self.values()].reduce((a, b) => a + b, 0);
  console.log(`PROF total ${total.toFixed(0)} ms`);
  for (const [k, v] of [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`PROF ${v.toFixed(0).padStart(6)} ms  ${k}`);
}

/** Inclusive (total) time per function, top 40: who CALLS the hot leaves. */
function printInclusive(prof) {
  const byId = new Map(prof.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of prof.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const tot = new Map();
  for (let i = 0; i < prof.samples.length; i++) {
    const dt = (prof.timeDeltas[i] ?? 0) / 1000;
    const seen = new Set();
    for (let id = prof.samples[i]; id !== undefined; id = parent.get(id)) {
      const cf = byId.get(id).callFrame;
      const key = `${cf.functionName || '(anon)'} ${String(cf.url).split('/').pop()}:${cf.lineNumber + 1}:${cf.columnNumber}`;
      if (seen.has(key)) continue;
      seen.add(key);
      tot.set(key, (tot.get(key) ?? 0) + dt);
    }
  }
  for (const [k, v] of [...tot.entries()].sort((a, b) => b[1] - a[1]).slice(0, 60)) console.log(`PROF INCL ${v.toFixed(0).padStart(6)} ms  ${k}`);
}

const T = { start: Date.now() };
const lap = (k) => { T[k] = ((Date.now() - T.start) / 1000).toFixed(1); };
fs.mkdirSync(OUT, { recursive: true });
const server = URL0 ? null : await serve();
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 120000,
  userDataDir: PROFILE,
  args: chromeArgs('webgpu', { extra: ['--ignore-certificate-errors'] })
});
lap('launch');
const errs = [];
const rows = [];
const boot = [];
let backend = { actual: 'webgpu' };
try {
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text().slice(0, 300));
    else if (GREP && GREP.test(m.text())) boot.push(`${((Date.now() - T.start) / 1000).toFixed(1)} LOG ${m.text().slice(0, 400)}`);
    else if (m.text().startsWith('[BOOT]')) boot.push(`${((Date.now() - T.start) / 1000).toFixed(1)} ${m.text().slice(7, 160)}`);
  });
  page.on('pageerror', (e) => errs.push('pageerror ' + String(e).slice(0, 300)));
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  const first = cams[0];
  const root = URL0 || `http://127.0.0.1:${PORT}${BASE}${flag('page', '')}`; // PT.1: --page ptlab.html shoots a lab entry from the same dist
  const url = `${root}${root.includes('?') ? '&' : '?'}${QUERY}&${camQuery(first.spec)}`;
  const PROF = process.argv.includes('--profile');
  const cdp = PROF ? await page.createCDPSession() : null;
  if (cdp) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 2000 });
    await cdp.send('Profiler.start');
  }
  if (process.argv.includes('--wbCount')) {
    // count queue.writeBuffer calls / bytes and submits (per frame, read after the shots)
    await page.evaluateOnNewDocument(() => {
      const q = globalThis.GPUQueue?.prototype; if (!q) return;
      const st = { wb: 0, bytes: 0, submit: 0, sizes: {} };
      globalThis.__wb = st;
      const wb = q.writeBuffer, sub = q.submit;
      q.writeBuffer = function (...a) {
        st.wb++; const n = a[4] ?? (a[2]?.byteLength ?? 0); st.bytes += n;
        const k = n <= 64 ? '<=64' : n <= 256 ? '<=256' : n <= 1024 ? '<=1K' : n <= 16384 ? '<=16K' : '>16K';
        st.sizes[k] = (st.sizes[k] ?? 0) + 1;
        return wb.apply(this, a);
      };
      q.submit = function (...a) { st.submit++; return sub.apply(this, a); };
    });
  }
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  lap('dom');
  await page.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: Number(flag('loaderMs', '45000')) });
  lap('loader');
  if (cdp) printProfile((await cdp.send('Profiler.stop')).profile);
  try { backend = (await page.evaluate(() => globalThis.window.__STRAND.info().gpuBackend)) || backend; } catch { /* keep */ }
  for (let k = 0; k < cams.length; k++) {
    const c = cams[k];
    const t0 = Date.now();
    if (k > 0) await page.evaluate((p) => globalThis.window.__STRAND.setPose(p), camPose(c.spec));
    const r = await waitReady(page, k > 0 ? 800 : 300);
    const EVAL = flag('evalJs', '');
    if (EVAL) {
      // experiment hook (needs ?bench=1 for window.__APP): runs once per cam after ready
      const out = await page.evaluate((code) => {
        try { return String(new Function('app', code)(globalThis.window.__APP)); } catch (e) { return 'evalJs error ' + e; }
      }, EVAL);
      console.log('BOOT evalJs ' + out.slice(0, 300));
      try { fs.writeFileSync(path.join(OUT, `eval_${c.name}.txt`), out); } catch { /* probe only */ }
      await new Promise((res) => setTimeout(res, 1000));
    }
    await savePng(page, backend, path.join(OUT, `${c.name}.png`));
    const i = await page.evaluate(() => {
      const x = globalThis.window.__STRAND.info();
      return { cam: [x.camX, x.camY, x.camZ].map((v) => +Number(v).toFixed(1)), cpuFrameMs: x.cpuFrameMs };
    });
    let fps = null;
    const fpsMs = Number(flag('fpsMs', '0'));
    if (fpsMs > 0) {
      fps = await page.evaluate(async (ms) => {
        const s = globalThis.window.__STRAND;
        const f0 = s.info().frame, t0 = performance.now();
        await new Promise((r) => setTimeout(r, ms));
        return +((s.info().frame - f0) * 1000 / (performance.now() - t0)).toFixed(1);
      }, fpsMs);
    }
    let gpu = null;
    if (process.argv.includes('--gpu')) {
      gpu = await page.evaluate(async () => {
        const s = globalThis.window.__STRAND;
        s.resetGpu?.();
        await new Promise((r) => setTimeout(r, 2500));
        const g = s.gpuReport?.(); const seg = g?.segments || {};
        return Object.fromEntries(Object.entries(seg).filter(([, v]) => typeof v === 'number' && v > 0.2).map(([k, v]) => [k, +v.toFixed(2)]));
      });
    }
    let wbc = null;
    if (process.argv.includes('--wbCount')) {
      wbc = await page.evaluate(async () => {
        const st = globalThis.__wb, s = globalThis.window.__STRAND;
        const snap = () => ({ wb: st.wb, bytes: st.bytes, submit: st.submit, sizes: { ...st.sizes }, f: s.info().frame });
        const a = snap(); await new Promise((r) => setTimeout(r, 3000)); const b = snap();
        const fr = Math.max(1, b.f - a.f);
        const sizes = Object.fromEntries(Object.keys(b.sizes).map((k) => [k, +(((b.sizes[k] ?? 0) - (a.sizes[k] ?? 0)) / fr).toFixed(1)]));
        const per = (x) => +(x / fr).toFixed(1);
        const perFrame = { writeBuffer: per(b.wb - a.wb), kB: per((b.bytes - a.bytes) / 1024), submit: per(b.submit - a.submit) };
        return { perFrame, sizes, frames: fr };
      });
    }
    rows.push({ name: c.name, gpu, wbc, readyMs: r.ms, timedOut: r.timedOut, totalS: +((Date.now() - t0) / 1000).toFixed(1), fps, ...i });
  }
  if (process.argv.includes('--census')) {
    // Which attributes / meshes re-upload each frame (needs ?bench=1 for window.__APP).
    const c = await page.evaluate(async () => {
      const app = globalThis.window.__APP;
      if (!app) return { err: 'no __APP (add bench=1 to --query)' };
      const snap = () => {
        const m = new Map();
        app.scene.traverse((o) => {
          const g = o.geometry; if (!g) return;
          for (const [n, a] of Object.entries(g.attributes)) {
            const d = a.isInterleavedBufferAttribute ? a.data : a;
            m.set(d, { v: d.version, who: `${o.name || o.type}/${n}`, bytes: d.array.byteLength, vis: o.visible });
          }
        });
        return m;
      };
      const raf = () => new Promise((r) => globalThis.requestAnimationFrame(r));
      const a = snap();
      for (let i = 0; i < 30; i++) await raf();
      const b = snap();
      const rows = [];
      for (const [d, x] of b) { const y = a.get(d); if (y && x.v > y.v) rows.push([x.who, x.v - y.v, +(x.bytes / 1048576).toFixed(2), x.vis]); }
      rows.sort((p, q) => q[1] * q[2] - p[1] * p[2]);
      let meshes = 0, vis = 0, mats = new Set();
      app.scene.traverse((o) => { if (o.isMesh || o.isPoints || o.isLine) { meshes++; if (o.visible) vis++; mats.add(o.material); } });
      const info = app.renderer.info?.render ?? {};
      return { meshes, vis, mats: mats.size, calls: info.drawCalls ?? info.calls, tris: info.triangles, churn: rows.slice(0, 30) };
    });
    console.log('PROF CENSUS ' + JSON.stringify(c));
  }
  if (process.argv.includes('--passDump')) {
    // One frame: every renderObject call grouped by render target (needs ?bench=1).
    const d = await page.evaluate(async () => {
      const app = globalThis.window.__APP;
      if (!app) return { err: 'no __APP (add bench=1)' };
      const r = app.renderer;
      const rows = [];
      const origRender = r.render.bind(r);
      let pass = 0;
      r.render = (scene, cam) => { pass++; return origRender(scene, cam); };
      const origFn = r._renderObjectFunction;
      r.setRenderObjectFunction((object, scene, camera, geometry, material, group, ...rest) => {
        const t = r.getRenderTarget();
        const tn = t ? `${t.texture?.name || 'rt'}${t.width}x${t.height}` : 'canvas';
        const idx = geometry.index ? geometry.index.count : (geometry.attributes.position?.count ?? 0);
        // instances: InstancedMesh.count, else InstancedBufferGeometry.instanceCount (a plain Mesh = 1)
        const inst = object.isInstancedMesh ? object.count : (geometry.isInstancedBufferGeometry ? geometry.instanceCount : 1);
        let path = `${object.name || object.type}[${geometry.name || '-'}|${material.name || material.type}]`; let p = object.parent;
        for (let k = 0; k < 2 && p; k++, p = p.parent) path = `${p.name || p.type}>${path}`;
        rows.push([pass, tn, camera.isOrthographicCamera ? 'ortho' : 'persp', path, Math.round(idx / 3 * (Number.isFinite(inst) ? inst : 1))]);
        return r.renderObject(object, scene, camera, geometry, material, group, ...rest);
      });
      await new Promise((res) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(res)));
      r.setRenderObjectFunction(origFn ?? null);
      r.render = origRender;
      const by = {};
      for (const [ps, tn, cam, path, tris] of rows) {
        const k = `${ps}|${tn}|${cam}`;
        by[k] ??= { calls: 0, tris: 0, top: {} };
        by[k].calls++; by[k].tris += tris;
        const e = (by[k].top[path] ??= [0, 0]); e[0] += tris; e[1]++;
      }
      for (const v of Object.values(by)) v.top = Object.entries(v.top).sort((a, b) => b[1][1] - a[1][1] || b[1][0] - a[1][0]).slice(0, 60);
      return by;
    });
    for (const [k, v] of Object.entries(d)) console.log(`PROF PASS ${k} calls ${v.calls} tris ${(v.tris / 1e6).toFixed(2)}M ${JSON.stringify(v.top)}`);
  }
  const FRAME_PROF = Number(flag('frameProf', '0'));
  if (FRAME_PROF > 0) {
    const fc = await page.createCDPSession();
    await fc.send('Profiler.enable');
    await fc.send('Profiler.setSamplingInterval', { interval: 500 });
    const f0 = await page.evaluate(() => globalThis.window.__STRAND.info().frame);
    await fc.send('Profiler.start');
    await new Promise((r) => setTimeout(r, FRAME_PROF));
    const prof = (await fc.send('Profiler.stop')).profile;
    const f1 = await page.evaluate(() => globalThis.window.__STRAND.info().frame);
    console.log(`PROF frames ${f1 - f0} in ${FRAME_PROF} ms = ${((f1 - f0) * 1000 / FRAME_PROF).toFixed(1)} fps`);
    printProfile(prof);
    printInclusive(prof);
    fs.writeFileSync(path.join(OUT, 'frame.cpuprofile'), JSON.stringify(prof));
  }
  lap('done');
} catch (e) {
  errs.push('fastshot ' + String(e).slice(0, 300));
} finally {
  await browser.close();
  server?.close();
}
if (process.argv.includes('--boot') || GREP) for (const b of boot) console.log('BOOT ' + b);
console.log(JSON.stringify({ out: OUT, backend: backend.actual, timesS: T, cams: rows,
  errCount: errs.length, errors: [...new Set(errs)].slice(0, 8) }));
process.exit(0);
