/* fps_gate.mjs — the honest fps gate (runs on the 3060 via tools/fps_gate.mjs).
 * Purpose: measure what the USER gets: 1920x1080, normal vsync Chrome (NO
 * uncapped flags), real on-foot walking on three fixed routes plus the stills.
 * The old uncapped harness measured rAF free-run; the W key used to FLY
 * (App.setPose did not re-seat the rig). Both are fixed; this file is the
 * gate the planner set: PASS = TIME-WEIGHTED mean (total frames / total
 * elapsed over all windows) >= 40 fps AND main+sea <= 22 ms at EVERY sample
 * point. A per-point fps below 40 is reported, never a point-fail; frame-ms
 * stats (worst/p95/p99/max) are reported separately, in ms.
 * Inputs: --query (the candidate arms), --routeSeconds, --stillSeconds,
 * --pointSeconds, --out (default fps_gate.json, written in cwd).
 * Outputs: JSON on stdout (last line) + the file. GPU ms per point: `main`
 * segment + `seaMs` = sum of the `sea.*` offscreen segments (the sea's whole
 * GPU bill). Timing rule: renderer.info()/info() are NEVER polled inside a
 * timing window - each window reads rAF deltas, then drains the GPU timer.
 * At each still, `--costFrames` (default 20; `--noCost` to skip) runs one
 * hide-one sweep in its own window (NOT a timing window, so info() is fine) and
 * reports grassMs/nearGrassMs/terrainMs/forbMs/skyMs = main - main:<system>.
 * Invariants: seed 7, quality high, deviceScaleFactor 1; routes walk from a
 * STANDING pose (no `y` -> the rig walks, never flies); Chrome is closed in
 * the finally block - never leave it running on the shared box. */
import fs from 'node:fs';
import { flag, CONVERGED, startStaticServer, launchChrome, closeChrome, openStrandPage } from './lib/harness.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const QUERY = flag(argv, '--query', '');
/* User rule 11-07: a bench run takes under 1 minute. Measuring is short, the first
 * pose is the boot pose so it streams once, and the settle wait per pose is capped:
 * a pose that has not settled by then is measured anyway and marked `unsettled`.
 * A point that does not fit BUDGET_S is skipped and listed in the result. */
const ROUTE_S = Number(flag(argv, '--routeSeconds', '8'));
const STILL_S = Number(flag(argv, '--stillSeconds', '3'));
const POINT_S = Number(flag(argv, '--pointSeconds', '1'));
const BUDGET_S = Number(flag(argv, '--budgetSeconds', '38'));
const SETTLE_CAP_S = Number(flag(argv, '--settleCapSeconds', '8'));
const T0 = Date.now();
const elapsedWallS = () => (Date.now() - T0) / 1000;
const OUT = flag(argv, '--out', 'fps_gate.json');
/* Cost split (planner docs/G9_SEAMLESS_GRASS.md, Fixes d): one sweep per still,
 * window so it never corrupts an fps window (the sweep HIDES a system while it
 * runs). grass = main - main:grass (one query/frame -> trustworthy spans). */
const COST = !argv.includes('--noCost');
const COST_FRAMES = Number(flag(argv, '--costFrames', '20'));
const unsettled = [];
const VP = { width: 1920, height: 1080, deviceScaleFactor: 1 };
const T_HOURS = 8.4;

/* Fixed routes (planner set): meadow at ref01, the hillside cam, the forest
 * edge (veg_grove's stand). No `y`: applyPose STANDS the camera on the height
 * field, so the rig starts in walk mode (player.ts teleportPose rule). */
// worst first: what does not fit the budget is what matters least
/* S1 SPEED (docs/P1_PATH_REF.md follow-up): the 123 fps bench is a 380 m FLY route, and the
 * user walks, so it never measured what the user sees. Our own poses are missing
 * from the shipped set:
 * `labplot` walks INSIDE the habitat-lab plot at eye height, and the user's two own
 * poses - c1 (the path) and u2 (standing in the sward) - are stills. `--poses a,b`
 * runs a named subset only, so one 1-minute pass measures exactly the poses a task
 * is about instead of spending its budget on the shipped set. */
const ROUTES_ALL = [
  { name: 'labplot', x: -1820.6, z: -4031.5, yaw: 2.0, pitch: -0.05, timeOfDay: T_HOURS / 24 },
  { name: 'hillside', x: -1857.7, z: -4312.7, yaw: 1.35, pitch: -0.095, timeOfDay: T_HOURS / 24 },
  { name: 'meadow_ref01', x: -1861.5, z: -4315.0, yaw: 1.34, pitch: -0.1, timeOfDay: T_HOURS / 24 },
  { name: 'forest_edge', x: 850, z: 480, yaw: 5.5, pitch: -0.1, timeOfDay: 0.35 }
];
const STILLS_ALL = [
  { name: 'ref01', x: -1861.5, z: -4315.0, y: 63.5, yaw: 1.34, pitch: -0.1, timeOfDay: T_HOURS / 24 },
  { name: 'user_c1', x: -1813.72, z: -4050.18, y: 19.25, yaw: 2.878, pitch: -0.28, timeOfDay: T_HOURS / 24 },
  { name: 'user_u2', x: -1822.7, z: -4012.0, y: 15.0, yaw: 1.8055, pitch: -0.045, timeOfDay: T_HOURS / 24 },
  { name: 'user_g5', x: -2037.9, z: -4049.2, y: 94.8, yaw: 2.0475, pitch: -0.055, timeOfDay: T_HOURS / 24 },
  { name: 'high', x: -2000, z: -4400, y: 207, yaw: 1.1425, pitch: -0.74, timeOfDay: T_HOURS / 24 }
];
/* A named subset, or the shipped set. The first still is also the BOOT pose, so a
 * subset boots inside it and its streams are fetched once. */
const ONLY = flag(argv, '--poses', '').split(',').map((n) => n.trim()).filter(Boolean);
const ROUTES = ONLY.length ? ROUTES_ALL.filter((r) => ONLY.includes(r.name)) : ROUTES_ALL;
const STILLS = ONLY.length ? STILLS_ALL.filter((s) => ONLY.includes(s.name)) : STILLS_ALL;
if (!ROUTES.length && !STILLS.length) throw new Error(`--poses matched nothing: ${ONLY.join(',')}`);
if (!STILLS.length) STILLS.push(STILLS_ALL[0]);
const FPS_MIN = 40;
const MAIN_SEA_MAX_MS = 22;

const log = (...a) => console.error('[gate]', ...a);

/* Browser side: one timing window = `seconds` of rAF deltas, then the GPU
 * drain. No info() inside. seaMs sums every `sea.*` segment. */
const INSTALL = `(() => {
  const A = window.__APP;
  const M = window.__M = {};
  const raf = () => new Promise(requestAnimationFrame);
  M.window = async (secs) => {
    A.timer.setFilter(null);
    await M.frames(6);
    A.timer.reset();
    const d = []; const t0 = performance.now(); let t = t0;
    while (performance.now() - t0 < secs * 1000) { await raf(); const u = performance.now(); d.push(u - t); t = u; }
    for (let i = 0; i < 60; i++) { const r = window.__STRAND.gpuReport(); if (r.outstanding === 0) break; await raf(); }
    const r = window.__STRAND.gpuReport();
    const s = d.slice().sort((a, b) => a - b); const n = s.length;
    const sea = Object.entries(r.segments).filter(([k]) => k.startsWith('sea.')).reduce((a, [, v]) => a + v, 0);
    return { n, fps: +(1000 * n / (t - t0)).toFixed(2),
      p50: +s[n >> 1].toFixed(1), p95: +s[(n * 0.95) | 0].toFixed(1),
      p99: +s[Math.min(n - 1, (n * 0.99) | 0)].toFixed(1), max: +s[n - 1].toFixed(1),
      main: r.segments.main ?? null, seaMs: +sea.toFixed(2),
      pos: A.camera.position.toArray().map((v) => +v.toFixed(1)) };
  };
  M.frames = async (n) => { for (let i = 0; i < n; i++) await raf(); };
  M.costSplit = async (frames) => {
    window.__STRAND.resetGpu();
    const states = window.__STRAND.startGpuSweep(frames);
    const need = states.length * frames + 8;
    const f0 = window.__STRAND.info().appFrames;
    while (window.__STRAND.info().appFrames < f0 + need) await raf();
    let r = window.__STRAND.gpuReport();
    for (let i = 0; i < 90 && r.outstanding > 0; i++) { await raf(); r = window.__STRAND.gpuReport(); }
    window.__STRAND.stopGpuSweep();
    const s = r.segments;
    const d = (k) => (s.main != null && s[k] != null ? +(s.main - s[k]).toFixed(2) : null);
    return { states: states.length, main: s.main ?? null,
      grass: d('main:grass'), nearGrass: d('main:grassNear'), terrain: d('main:terrain'),
      forb: d('main:forb'), sky: d('main:sky') };
  };
  return true;
})()`;

/** STILLS[0] as a ?cam= string: boot there so its streams load once. */
const BOOT_CAM = `${STILLS[0].x},${STILLS[0].z},${STILLS[0].y},${STILLS[0].yaw},${STILLS[0].pitch},${T_HOURS}`;

/** Wait for the streams, at most capS: an unsettled pose is recorded, not waited for. */
async function settle(page, name, capS) {
  try {
    await page.waitForFunction(CONVERGED, { timeout: capS * 1000 });
  } catch {
    unsettled.push(name);
    log('unsettled after', capS, 's:', name);
  }
}

async function bootPage(browser, url) {
  const { page } = await openStrandPage(browser, {
    url, query: `bench=1&seed=7&quality=high&cam=${BOOT_CAM}${QUERY}`, viewport: VP, gotoTimeout: 60000
  });
  await settle(page, 'boot', 30);
  await page.evaluate(INSTALL);
  return page;
}

async function gotoPose(page, pose) {
  await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(pose)})`);
  await settle(page, pose.name, SETTLE_CAP_S);
  await page.evaluate('window.__M.frames(30)');
}

async function stillRun(page, pose) {
  await gotoPose(page, pose);
  const w = await page.evaluate(`window.__M.window(${STILL_S})`);
  const cost = COST ? await page.evaluate(`window.__M.costSplit(${COST_FRAMES})`) : null;
  log('still', pose.name, w.fps, 'fps main', w.main, 'sea', w.seaMs,
    cost ? `grass ${cost.grass} near ${cost.nearGrass} terr ${cost.terrain}` : '');
  return { kind: 'still', name: pose.name, t: 0, ...w,
    ...(cost ? { grassMs: cost.grass, nearGrassMs: cost.nearGrass, terrainMs: cost.terrain,
      forbMs: cost.forb, skyMs: cost.sky } : {}) };
}

/** Walk the route: W down, sample POINT_S windows until ROUTE_S elapsed. */
async function routeRun(page, route) {
  await gotoPose(page, route);
  const from = await page.evaluate('window.__APP.camera.position.toArray()');
  await page.keyboard.down('KeyW');
  const points = [];
  for (let t = 0; t < ROUTE_S; t += POINT_S) {
    const w = await page.evaluate(`window.__M.window(${POINT_S})`);
    /* S0 (no-sudden-pop rule): the churn counters say whether the patch stream is
     * keeping up with the walk. Read AFTER the timing window closes - info()/params
     * are never polled inside one - so this cannot bias the frame numbers. A walk
     * that stops on `budget` or carries a frontier is a walk where grass lands late,
     * which is what the user sees as a pop. */
    const churn = await page.evaluate(`(() => {
      const g = window.__APP.params.grass;
      return { patches: g.patches, drawn: g.drawn, blades: g.blades,
        builds: +(g.buildsPerS ?? 0).toFixed(1), evictions: +(g.evictionsPerS ?? 0).toFixed(1),
        rebuilds: +(g.rebuildsPerS ?? 0).toFixed(1), resamples: +(g.resamplesPerS ?? 0).toFixed(1),
        frontier: g.frontier, stop: g.stop ?? 'none',
        done: !!g.done, nearDone: !!g.nearDone, streaming: !!g.streaming };
    })()`);
    points.push({ kind: 'route', name: route.name, t, ...w, churn });
    log('walk', route.name, `t=${t}`, w.fps, 'fps main', w.main, 'sea', w.seaMs,
      '| patches', churn.patches, 'blades', churn.blades, 'builds/s', churn.builds,
      'evict/s', churn.evictions, 'resample/s', churn.resamples,
      'frontier', churn.frontier, 'stop', churn.stop,
      'nearDone', churn.nearDone ? 'Y' : 'n', 'streaming', churn.streaming ? 'Y' : 'n');
  }
  /* S1b: the still split says nothing about a walk, which costs about twice a
   * still. Take the SAME hide-one sweep while W is still held, so the numbers are
   * the walk's own: the question is which system pays for motion - the grass that
   * must build cells, or the terrain that must land new tiles. Not a timing
   * window, so info() is allowed here (same rule as the still split). */
  const walkCost = COST ? await page.evaluate(`window.__M.costSplit(${COST_FRAMES})`) : null;
  await page.keyboard.up('KeyW');
  const to = await page.evaluate('window.__APP.camera.position.toArray()');
  return { name: route.name, walkCost, from: from.map((v) => +v.toFixed(1)), to: to.map((v) => +v.toFixed(1)), points };
}

/** Gate math over every sample point (routes + stills). The mean is
 * TIME-WEIGHTED - total frames / total elapsed - so a 5 s still and a 2 s
 * route window do not count the same. Each point carries `n` (frames) and
 * `fps`, so elapsed = 1000*n/fps ms; the recompute of a committed JSON uses
 * exactly these captured fields. */
function gate(points) {
  const frames = points.reduce((a, p) => a + p.n, 0);
  const elapsedMs = points.reduce((a, p) => a + (1000 * p.n) / p.fps, 0);
  const mean = +((1000 * frames) / elapsedMs).toFixed(2);
  const fps = points.map((p) => p.fps).sort((a, b) => a - b);
  const ms = (p) => (p.main ?? 0) + p.seaMs;
  const fails = points.filter((p) => ms(p) > MAIN_SEA_MAX_MS)
    .map((p) => `${p.name}@${p.t}s fps ${p.fps} main+sea ${+ms(p).toFixed(1)}`);
  return {
    points: points.length, frames, elapsedS: +(elapsedMs / 1000).toFixed(2),
    meanFps: mean,
    fpsPerPoint: points.map((p) => ({ name: p.name, t: p.t, fps: p.fps })),
    worstFps: fps[0], maxFps: fps[fps.length - 1],
    // frame-ms spread over ALL frames is not recoverable from per-window
    // percentiles, so these are the WORST per-window values, labelled as such.
    p95MsWorst: Math.max(...points.map((p) => p.p95)),
    p99MsWorst: Math.max(...points.map((p) => p.p99)),
    maxMs: Math.max(...points.map((p) => p.max)),
    worstMainSea: +Math.max(...points.map(ms)).toFixed(2),
    rule: `time-weighted mean >= ${FPS_MIN} fps AND main+sea <= ${MAIN_SEA_MAX_MS} ms at every point`,
    pass: mean >= FPS_MIN && fails.length === 0
  };
}

const server = await startStaticServer({ root: path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist') });
const url = server.url;
const out = { meta: { query: QUERY, res: '1920x1080', vsync: true, routeSeconds: ROUTE_S, stillSeconds: STILL_S } };
try {
  const b = await launchChrome({ gpu: 'webgl', uncapped: false, protocolTimeout: 1800000 });
  try {
    const page = await bootPage(b, url);
    out.stills = [];
    out.routes = [];
    out.skipped = [];
    const fits = (needS) => elapsedWallS() + needS + SETTLE_CAP_S <= BUDGET_S;
    // the boot still, then the worst route, then the rest as far as the budget goes
    out.stills.push(await stillRun(page, STILLS[0]));
    /* A `--poses` subset may name stills only (the shape a cost arm needs: one
     * pose, nothing else). ROUTES is then empty, so there is no first route. */
    if (ROUTES.length) out.routes.push(await routeRun(page, ROUTES[0]));
    for (const s of STILLS.slice(1)) {
      if (fits(STILL_S)) out.stills.push(await stillRun(page, s));
      else out.skipped.push(s.name);
    }
    for (const r of ROUTES.slice(1)) {
      if (fits(ROUTE_S)) out.routes.push(await routeRun(page, r));
      else out.skipped.push(r.name);
    }
    out.unsettled = unsettled;
    out.wallS = +elapsedWallS().toFixed(1);
    log('wall', out.wallS, 's | skipped', out.skipped.join(',') || 'none', '| unsettled', unsettled.join(',') || 'none');
    await page.close();
    out.gate = gate([...out.stills, ...out.routes.flatMap((r) => r.points)]);
    log('gate', JSON.stringify(out.gate));
  } finally { await closeChrome(b); }
} finally { server.close(); }
fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(JSON.stringify(out));
