/* cost_probe.mjs — the promoted cost probe (runs on the 3060 via
 * tools/cost_remote.mjs; scratch ancestry strand-plan-evidence/cost_probe*.mjs).
 * Purpose: answer "who draws the triangles and what does each fragment feature
 * cost" with an honest protocol:
 *  - TRIANGLE LEDGER: wrap renderer.renderBufferDirect and count the info()
 *    delta per (render target | object name | program | geometry name), so a
 *    budget row names its geometry instead of guessing from draw order.
 *  - HIDE-ONE-SYSTEM: hide one benchHide system, settle `--settle` frames,
 *    time a `--window`-frame GPU window, repeat `--repeats` times; report the
 *    per-system mean saving and the NOISE FLOOR (max-min of the repeats). A
 *    zero-draw row (grassNear off, a hidden-but-idle system) must read ~0;
 *    that is the protocol's own sanity check.
 *  - KILL-SWITCH ARMS: reload the page per `?tk=`/`?gk=` define arm
 *    (src/debug/kills.ts) and price one fragment feature per arm.
 * Timing rule: NEVER call renderer.info()/info() inside a timing window -
 * `win()` only awaits rAF and reads the GPU timer after the window; the
 * ledger wrapper is switched OFF (M.led=null) before any window.
 * Inputs: --poses 'a;b' (named POSES keys or cam:x,z,y,yaw,pitch,tHours),
 * --query (app query, e.g. the candidate arms), --arms ',tk=MOSS,gk=ALLFRAG',
 * --settle/--window/--repeats, --capped (vsync ON - GPU ms is unaffected).
 * Outputs: one JSON line on stdout (driver parses it) + cost_probe.json here.
 * Invariants: seed 7, quality high, 1920x1080; CONVERGED before every window. */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { flag, CONVERGED, startStaticServer, launchChrome, closeChrome, openStrandPage } from './lib/harness.mjs';

const argv = process.argv.slice(2);
const QUERY = flag(argv, '--query', '');
const POSES_ARG = flag(argv, '--poses', 'user');
const ARMS = ['', ...flag(argv, '--arms', '').split(',').filter(Boolean)];
/* A price arm needs the base number only: `--noHide` skips the triangle ledger and
 * the hide-one cycle, so one pose is one boot and one window (~45 s, not ~4 min). */
const NO_HIDE = argv.includes('--noHide');
/* L2.1: `--stageMatrix '5,15,40,100'` prices the ground per distance band and
 * per stage in ONE boot per pose (runtime uniforms, no reloads). */
const STAGE_FLATS = flag(argv, '--stageMatrix', '').split(',').filter(Boolean).map(Number).filter((v) => v > 0);
/* `--stages TEX` runs ONLY these stage arms on the flats and skips the hide-one
 * ledger (one boot, ~5 windows - the single-arm price the planner asked for). */
const STAGE_ONLY = flag(argv, '--stages', '').split(',').filter(Boolean);
/* Price an INTERACTION (blades hiding ground) rather than one system.
 * `--combos 'grass+grassNear;terrain+grass+grassNear'` runs ONE FRESH
 * BOOT per combo (no state carry-over between arms) on the poses in
 * `--comboPoses` (default the `--poses` list); `--comboBase` adds a base boot per
 * pose so the delta is measured, not inferred. A single name = a hide-one row. */
const COMBOS = flag(argv, '--combos', '').split(';').filter(Boolean);
const COMBO_POSES = flag(argv, '--comboPoses', '');
const COMBO_BASE = argv.includes('--comboBase');
const SETTLE = Number(flag(argv, '--settle', '150'));
const WINDOW = Number(flag(argv, '--window', '100'));
const REPEATS = Number(flag(argv, '--repeats', '3'));
const CAPPED = argv.includes('--capped');
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const VP = { width: 1920, height: 1080, deviceScaleFactor: 1 };

const NAMED = {
  ref01: { x: -1861.5, z: -4315.0, y: 63.5, yaw: 1.34, pitch: -0.1, timeOfDay: 8.4 / 24 },
  user: { x: -1857.7, z: -4312.7, y: 63.1, yaw: 1.35, pitch: -0.095, timeOfDay: 8.4 / 24 },
  high: { x: -2000, z: -4400, y: 207, yaw: 1.1425, pitch: -0.74, timeOfDay: 8.4 / 24 },
  user_g5: { x: -2037.9, z: -4049.2, y: 94.8, yaw: 2.0475, pitch: -0.055, timeOfDay: 8.4 / 24 },
  walker: { x: -1861.5, z: -4315.0, yaw: 1.34, pitch: -0.1, timeOfDay: 8.4 / 24 },
  veg_grove: { x: 850, z: 480, y: 168.9, yaw: 5.5, pitch: -0.1, timeOfDay: 0.35 }
};

/** `ref01` or `cam:x,z,y,yaw,pitch,tHours` -> a setPose object; y omitted STANDS. */
function resolvePose(spec) {
  if (NAMED[spec]) return NAMED[spec];
  if (!spec.startsWith('cam:')) throw new Error(`unknown pose '${spec}'`);
  const p = spec.slice(4).split(',').map(Number);
  return { x: p[0], z: p[1], ...(p[2] !== 0 ? { y: p[2] } : {}), yaw: p[3], pitch: p[4], timeOfDay: p[5] / 24 };
}

const log = (...a) => console.error('[cost]', ...a);
/* LEDGER_FRAMES: the ledger window. Entries carry RAW totals and per-frame
 * values (tris/draws divided by this frame count) - a draw call seen 30x in
 * 30 frames is one draw per frame, and only the per-frame number is
 * comparable with the bench's renderer.info rows. Recorded in meta. */
const LEDGER_FRAMES = 30;
/* A window whose page failed to fetch an asset is not a valid measurement: a
 * missing splat texture makes the ground fragment cheap and the frame time lies
 * by up to 2x (docs/G8_PERF.md, 11-06 "the base is not stable"). Every failed
 * request and console error lands here and travels in meta. */
const failedRequests = [];
const noteError = (type, message) => failedRequests.push(`${type}: ${message}`.slice(0, 220));
const out = { meta: { query: QUERY, settle: SETTLE, window: WINDOW, repeats: REPEATS, capped: CAPPED, ledgerFrames: LEDGER_FRAMES, stageFlats: STAGE_FLATS, failedRequests } };
const save = () => fs.writeFileSync('cost_probe.json', JSON.stringify(out, null, 1));

/** One boot of the app for one measurement window: the shared viewport and
 * goto timeout plus the error sink, so every run carries its failed fetches. */
const bootPage = (browser, url, query) =>
  openStrandPage(browser, {
    url, query: `bench=1&seed=7&quality=high${query}`, viewport: VP, gotoTimeout: 180000,
    onError: noteError
  });

/* Browser-side helpers. `win` is the ONLY timer: rAF deltas + the GPU query
 * read after the window (drain <= 40 frames). No info() anywhere in it. */
const INSTALL = `(() => {
  const A = window.__APP, R = A.renderer;
  const M = window.__M = { led: null };
  const o = R.renderBufferDirect;
  R.renderBufferDirect = function (cam, sc, geo, mat, obj, grp) {
    if (!M.led) return o.call(this, cam, sc, geo, mat, obj, grp);
    const b = R.info.render.triangles;
    o.call(this, cam, sc, geo, mat, obj, grp);
    const d = R.info.render.triangles - b;
    const rt = R.getRenderTarget();
    const head = (mat.vertexShader || mat.type || '').trimStart().split('\\n')[0].slice(0, 24);
    const k = (rt ? rt.width + 'x' + rt.height : 'screen') + ' | ' + (obj.name || '-') +
      ' | ' + head + ' geo=' + (geo.name || '');
    const e = M.led[k] ||= { order: Object.keys(M.led).length, draws: 0, tris: 0,
      transparent: !!mat.transparent, depthWrite: mat.depthWrite, ro: obj.renderOrder };
    e.draws++; e.tris += d;
  };
  const raf = () => new Promise(requestAnimationFrame);
  M.frames = async (n) => { for (let i = 0; i < n; i++) await raf(); };
  M.ledger = async (n) => { M.led = {}; await M.frames(n); const l = M.led; M.led = null;
    for (const k in l) { l[k].trisPerFrame = +(l[k].tris / n).toFixed(1); l[k].drawsPerFrame = +(l[k].draws / n).toFixed(2); }
    return l; };
  M.win = async (n, seg = 'main') => {
    A.timer.setFilter((x) => x === seg);
    await M.frames(6);
    A.timer.reset();
    const d = []; let t = performance.now();
    for (let i = 0; i < n; i++) { await raf(); const u = performance.now(); d.push(u - t); t = u; }
    for (let i = 0; i < 40; i++) { const r = window.__STRAND.gpuReport(); if (r.outstanding === 0) break; await raf(); }
    const r = window.__STRAND.gpuReport();
    A.timer.setFilter(null);
    d.sort((a, b) => a - b);
    return { gpu: r.segments[seg] ?? null, frameMean: d.reduce((a, b) => a + b, 0) / n,
      p50: d[n >> 1], p95: d[(n * 0.95) | 0] };
  };
  M.sys = () => A.systems.filter((s) => s.benchHide).map((s) => s.name);
  M.hide = (name, h) => { for (const s of A.systems) if (s.name === name) s.benchHide(h); };
  M.info = () => window.__STRAND.info();
  return true;
})()`;

/** One hide-one system: `repeats` x (hide, settle, window, show, settle),
 * delta = base - hidden. The noise floor is max-min of the deltas. */
async function hideOne(page, system, base) {
  const deltas = [];
  for (let k = 0; k < REPEATS; k++) {
    await page.evaluate(`window.__M.hide(${JSON.stringify(system)}, true); window.__M.frames(${SETTLE})`);
    const h = await page.evaluate('window.__M.win(' + WINDOW + ')');
    deltas.push(+(base.gpu - h.gpu).toFixed(2));
    await page.evaluate(`window.__M.hide(${JSON.stringify(system)}, false); window.__M.frames(${SETTLE})`);
    log(' ', system, 'rep', k, 'delta', deltas[k], 'hidden', h.gpu);
  }
  const mean = +(deltas.reduce((a, b) => a + b, 0) / deltas.length).toFixed(2);
  const noise = +(Math.max(...deltas) - Math.min(...deltas)).toFixed(2);
  return { deltas, mean, noise };
}

/* L2.1 stage/band matrix, ONE boot. `flat<D>` = main ms with the ground flat
 * past D (all stages); `flat<D>:STAGE` = the extra ms that ONE stage costs past
 * D (mask re-admits it alone). A band's ms = flat at its near edge minus flat
 * at its far edge; a stage's cost in the band = its beyond-near minus
 * beyond-far. Uniforms switch at runtime, so the matrix is windows on one pose. */
const STAGE_BITS = { STRATA: 1, HEX: 2, TRI: 4, LAY34: 8, TEX: 16, MICRO: 32, BIOME: 64, MACRO: 128, UNDER: 256, MOSS: 512, STREAK: 1024 };
async function stageMatrix(page, flats) {
  const win = async (flat, mask) => {
    await page.evaluate(`window.__STRAND.costProbe(${flat}, ${mask}); window.__M.frames(${SETTLE})`);
    return (await page.evaluate(`window.__M.win(${WINDOW})`)).gpu;
  };
  const rows = { full: await win(0, 0) };
  log('stage full', rows.full);
  for (const d of flats) {
    rows['flat' + d] = await win(d, 0);
    log('flat', d, rows['flat' + d]);
    for (const [name, bit] of Object.entries(STAGE_BITS)) {
      if (STAGE_ONLY.length && !STAGE_ONLY.includes(name)) continue;
      rows['flat' + d + ':' + name] = +(await win(d, bit) - rows['flat' + d]).toFixed(2);
      log('flat', d, name, rows['flat' + d + ':' + name]);
    }
  }
  await page.evaluate('window.__STRAND.costProbe(0, 0)');
  return rows;
}

async function poseRun(browser, url, name, pose) {
  const { page } = await bootPage(browser, url, QUERY);
  await page.waitForFunction(CONVERGED, { timeout: 240000 });
  await page.evaluate(INSTALL);
  await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(pose)})`);
  await page.waitForFunction(CONVERGED, { timeout: 180000 });
  await page.evaluate('window.__M.frames(200)');
  const r = { cam: await page.evaluate('window.__APP.camera.position.toArray()') };
  r.ledger = STAGE_ONLY.length || NO_HIDE ? {} : await page.evaluate(`window.__M.ledger(${LEDGER_FRAMES})`);
  // outside any timing window: renderer counters + the near-lattice gate
  r.info = await page.evaluate(`(() => { const i = window.__M.info(); return {
    calls: i.calls, triangles: i.triangles, grassNear: i.grassNear }; })()`);
  r.base = await page.evaluate(`window.__M.frames(150).then(() => window.__M.win(${WINDOW}))`);
  log(name, 'base main', r.base.gpu, 'ledger rows', Object.keys(r.ledger).length);
  r.hideOne = {};
  if (!STAGE_ONLY.length && !NO_HIDE) for (const s of await page.evaluate('window.__M.sys()')) r.hideOne[s] = await hideOne(page, s, r.base);
  if (STAGE_FLATS.length) r.stage = await stageMatrix(page, STAGE_FLATS);
  await page.close();
  return r;
}

/** One kill-arm row: fresh boot (defines compile at boot), settle, one window. */
async function armRun(browser, url, arm, pose) {
  const q = arm ? `&${arm}` : '';
  const { page } = await bootPage(browser, url, `${QUERY}${q}`);
  await page.waitForFunction(CONVERGED, { timeout: 240000 });
  await page.evaluate(INSTALL);
  await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(pose)})`);
  await page.waitForFunction(CONVERGED, { timeout: 180000 });
  await page.evaluate('window.__M.frames(200)');
  // A teleport needs the SAME settle budget a poseRun gets (CONVERGED + 200
  // frames is not enough: the ground around a cam 2 km away is still streaming
  // and an arm window taken there reads ~half the true cost - measured 18.35 ms
  // against 39.96 for the identical ship frame at `ref01`).
  await page.evaluate('window.__M.frames(330)');
  const info = await page.evaluate('window.__M.info()');
  const w = await page.evaluate(`window.__M.win(${WINDOW})`);
  await page.close();
  return { arm: arm || 'base', gpu: w.gpu, frameMean: +w.frameMean.toFixed(2),
    triangles: info.triangles };
}

/** One combo arm: FRESH BOOT, hide the named systems, settle, one window. The
 * boot-per-arm rule is what makes an interaction row trustworthy: a hide-one
 * ledger that cycles arms on one page carries the revealed-ground state from the
 * previous arm, which is how `forb` came out at 14.9 ms with 11.8 ms of noise. */
async function comboRun(browser, url, poseSpec, names) {
  const { page } = await bootPage(browser, url, QUERY);
  await page.waitForFunction(CONVERGED, { timeout: 240000 });
  await page.evaluate(INSTALL);
  await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(resolvePose(poseSpec))})`);
  await page.waitForFunction(CONVERGED, { timeout: 180000 });
  await page.evaluate('window.__M.frames(200)');
  if (names.length) {
    for (const n of names) await page.evaluate(`window.__M.hide(${JSON.stringify(n)}, true)`);
    await page.evaluate(`window.__M.frames(${SETTLE})`);
  }
  const w = await page.evaluate(`window.__M.win(${WINDOW})`);
  const info = await page.evaluate('window.__M.info()');
  await page.close();
  return { arm: names.join('+') || 'base', gpu: w.gpu, frameMean: +w.frameMean.toFixed(2),
    calls: info.calls, triangles: info.triangles };
}

const server = await startStaticServer({ root: DIST });
const url = server.url;
try {
  const b = await launchChrome({ gpu: 'webgl', uncapped: !CAPPED, protocolTimeout: 1200000 });
  try {
    out.poses = {};
    for (const spec of POSES_ARG.split(';')) {
      if (!spec) continue;
      out.poses[spec] = await poseRun(b, url, spec, resolvePose(spec));
      save();
    }
    if (COMBOS.length) {
      out.combos = {};
      for (const spec of (COMBO_POSES || POSES_ARG).split(';').filter(Boolean)) {
        const rows = [];
        for (const combo of (COMBO_BASE ? [''] : []).concat(COMBOS)) {
          const row = await comboRun(b, url, spec, combo.split('+').filter(Boolean));
          rows.push(row); log('combo', spec, row.arm, row.gpu); save();
        }
        out.combos[spec] = { base: rows.find((r) => r.arm === 'base')?.gpu ?? null, rows };
      }
    }
    if (ARMS.length > 1) {
      out.arms = {};
      for (const spec of POSES_ARG.split(';').filter(Boolean)) {
        const rows = [];
        for (const arm of [...ARMS, '']) {
          const row = await armRun(b, url, arm, resolvePose(spec));
          rows.push(row); log('arm', spec.slice(0, 8), row.arm, row.gpu); save();
        }
        out.arms[spec] = { base: rows.at(-1)?.gpu ?? null, rows };
      }
    }
  } finally { await closeChrome(b); }
} finally { server.close(); }
save();
console.log(JSON.stringify(out));
