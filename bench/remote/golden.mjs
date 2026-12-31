/* golden.mjs - remote side of the golden-image gate (runs ON the 3060 box).
 *
 * Purpose: render a list of cameras in ONE Chrome session, each at a pinned
 *   simulation step, so two builds can be compared pixel by pixel. A refactor
 *   is correct only if its PNGs match the baseline's.
 * Baseline: the golden image is the shipped look - the no-query default (gNear 1 /
 *   gShade 1 / gTone 2): merged cards, no shell carpet under the sward, one full
 *   indexed blade per slot. The current reference plate set is `g95nofold`
 *   (tools/golden_cams.json); older sets such as `g9p0` predate look changes, so
 *   `--against g9p0` is a look-diff, not an identity check.
 * Usage (normally via tools/golden.mjs, never by hand):
 *   node golden.mjs --cams cams.json --out shots/golden/<label> [--res 1920x810]
 *     [--hold 3000] [--seed 7] [--query '&blades=0']
 *   cams.json = [{ "name": "worm", "cam": "x,z,y,yaw,pitch,tHours" }, ...]
 * Output: <out>/<name>.png per cam, plus <out>/golden.json
 *   ({ cams: [{ name, file, errors }], consoleErrors }). The last stdout line is
 *   that JSON.
 * Determinism (why each step exists):
 *   1. setPose teleports; the world stream must SETTLE at the new spot.
 *   2. Grass churn must be quiet, then resampleGrass() rebuilds the patches
 *      from the settled atlas, so the colours do not depend on stream order.
 *   3. holdAt(N) fast-forwards to sim step N and pins uTime, so wind, clouds
 *      and sway are the same in every run.
 *   4. Every cam boots its own page AT that cam (shootFresh): stream state
 *      depends on the camera's path, so a shared page is not repeatable.
 * How to change safely: keep the per-cam sequence identical for baseline and
 *   candidate runs; a change here invalidates every stored baseline, so re-shoot
 *   the baseline from the baseline commit after editing this file.
 * Rules: Chrome runs only on this box; never pkill chrome here (shared box). */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { chromeArgs } from './chrome-flags.mjs';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const CAMS = JSON.parse(fs.readFileSync(arg('cams', 'cams.json'), 'utf8'));
const OUT = arg('out', 'shots/golden/run');
const [WIDTH, HEIGHT] = arg('res', '1920x810').split('x').map(Number);
const HOLD = Number(arg('hold', '3000'));
const SEED = arg('seed', '7');
const QUERY = arg('query', '');
/* CHECKER 0.4 (docs/realism/CHECKER.md item 4): `--base https://…` boots the
 * DEPLOYED artifact - the same flags, the same default ANGLE (gl-egl), the same
 * settle and the same program query - so the report's `programs.failed` row is
 * about the build the user actually loads, not the copy this run staged. With it
 * the static dist server is skipped and the run ships nothing. */
const BASE = (argv.find((a) => a.startsWith('http')) ?? '').replace(/\/$/, '');
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const log = (...a) => console.error('[golden]', ...a);

/** Minimal static server for dist/ (same MIME set as gl_repro.mjs). */
function serveDist() {
  const mime = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.png': 'image/png', '.wasm': 'application/wasm'
  };
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(DIST, rel === '/' ? 'index.html' : rel);
    try {
      const data = fs.readFileSync(file);
      res.writeHead(200, { 'content-type': mime[path.extname(file)] ?? 'application/octet-stream' }).end(data);
    } catch {
      res.writeHead(404).end('nf');
    }
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

/** "x,z,y,yaw,pitch,tHours" -> the App's Pose object. */
function poseOf(cam) {
  const [x, z, y, yaw, pitch, timeOfDay] = cam.split(',').map(Number);
  return { x, z, y, yaw, pitch, timeOfDay };
}

const SETTLE = `(() => { const i = window.__STRAND.info();
  return (i.tiles === null || (i.tiles.pending === 0 && i.tiles.queued === 0 &&
    i.holes === 0 && i.inFlight === 0 && i.heightErr < 0.05)) &&
    i.scatter.nearDone && i.grass.nearDone && i.bush.nearDone &&
    i.tree.nearDone && i.palm.nearDone; })()`;

/** Wait until grass streaming has been idle for `ms` (see header, step 2). */
const QUIET = (ms) => `(() => {
  const g = window.__STRAND.info().grass;
  const q = g.buildsPerS === 0 && g.evictionsPerS === 0 && g.resamplesPerS === 0 && g.rebuildsPerS === 0;
  if (!q) { window.__q0 = 0; return false; }
  if (!window.__q0) window.__q0 = performance.now();
  return performance.now() - window.__q0 > ${ms}; })()`;

const frames = (n) => `new Promise((res) => { let k = 0;
  const f = () => (++k >= ${n} ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); })`;

/** One cam in its OWN page, booted at that cam. Streaming state (which tiles,
 * patches and the near tile bake exist) depends on where the camera has been,
 * so sharing one page across cams moved single near blades between runs; a
 * page booted at the cam is identical every run. */
async function shootFresh(browser, cam, errors) {
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 });
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`${cam.name}: ${m.text().slice(0, 300)}`);
      // GOLDEN_CONSOLE=1: boot prints (a bake's own ms line) are the proof a boot
      // budget held; errors are always collected whatever this is.
      else if (process.env.GOLDEN_CONSOLE) log(`page ${cam.name}: ${m.text().slice(0, 300)}`);
    });
    page.on('pageerror', (e) => consoleErrors.push(`${cam.name}: pageerror ${e.message}`.slice(0, 300)));
    const url = `${BASE || `http://127.0.0.1:${PORT}`}/?seed=${SEED}&cam=${cam.cam}&quality=high${QUERY}`;
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    await page.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 300_000 });
    await page.waitForFunction('window.__STRAND.info().frame > 150', { timeout: 120_000 });
    return await shootCam(page, cam, errors);
  } finally {
    await page.close();
  }
}

async function shootCam(page, cam, errors) {
  const soft = (p, what) => p.catch(() => errors.push(`${what} timeout`));
  const f0 = await page.evaluate('window.__STRAND.info().frame');
  await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(poseOf(cam.cam))})`);
  await page.waitForFunction(`window.__STRAND.info().frame > ${f0} + 30`, { timeout: 120_000 });
  await soft(page.waitForFunction(SETTLE, { timeout: 240_000, polling: 250 }), 'settle');
  await soft(page.waitForFunction(QUIET(2500), { timeout: 60_000, polling: 500 }), 'quiet');
  await page.evaluate('window.__q0 = 0; window.__STRAND.resampleGrass()');
  await soft(page.waitForFunction(QUIET(2500), { timeout: 60_000, polling: 500 }), 'resample');
  /* A program that failed to link draws NOTHING and says nothing: the far forb
   * program in bed2224 was rejected by ANGLE (a comma operator) and every card,
   * stem and leaf vanished with 0 console errors. Ask the GL directly. */
  const progs = await page.evaluate('window.__STRAND.glPrograms ? window.__STRAND.glPrograms() : { total: -1, failed: 0, failedNames: [] }');
  if (progs.failed > 0) errors.push(`LINK FAILED ${progs.failed}/${progs.total}: ${progs.failedNames.join(' ')}`);
  const step = await page.evaluate('window.__STRAND.info().simSteps ?? -1');
  if (step >= HOLD) errors.push(`live step ${step} already past hold ${HOLD}`);
  await page.evaluate(`window.__STRAND.holdAt(${HOLD})`);
  await page.evaluate(frames(4));
  const file = path.join(OUT, `${cam.name}.png`);
  await page.screenshot({ path: file });
  // the blade census the grass-variant table needs, taken at the same settled frame
  // the PNG shows (grass rebuilds only when the camera moves). `forbSpecies` is
  // the drawn-plant triple (dandelion, daisy, yarrow) at this cam - the proof a
  // parked species draws zero instances in the live field.
  const stats = await page.evaluate(`(() => { const i = window.__STRAND.info();
    return { blades: i.grass.blades, fanBlades: i.grass.fanBlades, drawn: i.grass.drawn,
      horizonCulled: i.grass.horizonCulled ?? 0,
      candidates: i.grass.candidates,
      forbPlants: i.forb?.plants ?? -1, forbSpecies: i.forb?.species ?? [-1, -1, -1],
      forbHeads: i.forb?.heads ?? -1,
      /* RL3.1b: the CONTENT census. A ground-layer change must never remove content, and
       * the blades/forb counters above cannot prove that - the trees, rocks, shrubs and
       * palms are the ones a placement gate silences when it keys on a layer id the
       * tuning table does not know (planner review RL3.1). Instances per cover stream,
       * taken in the same settled frame as the PNG. */
      cover: { rocks: i.scatter?.instances ?? -1, bushes: i.bush?.instances ?? -1,
        trees: i.tree?.instances ?? -1, palms: i.palm?.instances ?? -1 },
      /* P1b gate 2: the two budget numbers behind those counters, read in the same
       * settled frame as the PNG. A cam whose cover moved is explained here - scale is
       * the share of drawM that stream drew to this frame, capHits how often
       * the instance cap stopped a walk since boot (docs/arch/P1_BRIEF.md). */
      reach: window.__LODPROBE?.streams?.() ?? [],
      // P1b: is that cover the settled set or a flood still running? cells/pending
      // for the stream whose cover moved (palms at a far-draw cam) say which.
      palmStream: i.palm ?? null,
      calls: i.calls, triangles: i.triangles }; })()`);
  return { file, stats: { ...stats, programs: progs } };
}

fs.mkdirSync(OUT, { recursive: true });
const server = BASE ? null : await serveDist();
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 600_000,
  args: [...chromeArgs('webgl', { angle: 'gl-egl' }), '--enable-unsafe-swiftshader']
});
const consoleErrors = [];
const result = [];
const PORT = server ? server.address().port : 0;
try {
  for (const cam of CAMS) {
    const errors = [];
    const t0 = Date.now();
    const { file, stats } = await shootFresh(browser, cam, errors);
    log(cam.name, `${((Date.now() - t0) / 1000).toFixed(0)} s`, errors.join(',') || 'ok', JSON.stringify(stats));
    result.push({ name: cam.name, file, errors, ...stats });
  }
} finally {
  await browser.close();
  if (server) server.close();
}
const failedPrograms = result.reduce((n, c) => n + (c.programs?.failed ?? 0), 0);
if (failedPrograms > 0) {
  console.log(`GOLDEN FAIL: ${failedPrograms} shader program(s) did not link - the plates are void`);
  process.exitCode = 1;
}
const summary = { cams: result, consoleErrors, failedPrograms };
fs.writeFileSync(path.join(OUT, 'golden.json'), JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary));
