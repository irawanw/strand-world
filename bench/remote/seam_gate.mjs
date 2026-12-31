/* seam_gate.mjs - the seam gate, run on the 3060 (the seamless-grass brief).
 * Purpose: turn the user's rule "no sudden popup grass colour change, no sudden
 * popup grass appear" into two numbers, per camera and per route.
 *   (A) RING - colour pop in SPACE. After the golden settle+hold, a page-side CPU
 *       ray-march gives every grid pixel (every 4th px) its slant ground distance
 *       by marching __STRAND.heightAt; node pairs that distance with the plate's
 *       colour and reduces each distance bin to a MEDIAN Lab. `ringStep` is the
 *       largest Lab jump between neighbouring bins (overall and per band). The
 *       median makes it independent of the grass on screen (trees/rocks are noise).
 *   (B) WALK - pop in TIME. Seat the player on the height field, pin the sim with
 *       holdAt so wind is frozen, then step 0.25 m along yaw to 30 m. Between two
 *       consecutive frames `globalStep` is the Lab shift of the whole mean, and
 *       `blockSpike` is a frame's changed share (top 60 % band, 32 px blocks) over
 *       the route's rolling median - a pop is a temporal outlier.
 * Inputs: --cams (JSON array [{name, cam:"x,z,y,yaw,pitch,tHours"}]), --out, --res,
 *   --walkRes, --query, --label, --seed, --grid, --maxDist, --tol, --minPx, --modes,
 *   --bands, --shotStep, --walkStep, --walkDist, --walkRoutes, --stripCount.
 * Outputs: <out>/<cam>.png (L/a/b plot, bands marked) + <cam>_plate.png + <cam>.json;
 *   <out>/walk_<route>.png (film strip) + walk_<route>.json; <out>/summary.json; the
 *   summary as the LAST stdout line for the local driver to parse.
 * Invariants: WebGL2; ring deviceScaleFactor 1 (plate px == viewport px); ?bench=1
 *   so window.__APP exists for the march; one Lab definition (lib/seam.mjs) shared
 *   by ring and walk; streaming is camera-driven so a holdAt-frozen field still
 *   loads as the camera steps; per-step walk PNGs are deleted after decode.
 * Thresholds: ringStep <= 2.5, globalStep <= 0.5, blockSpike <= 2.0,
 *   regionStepSettled <= 3.0. regionStep is the crest-band luma step (--region,
 *   default x320-900 y106-213 at 1280x800): a faint straight tier band shifts the
 *   band MEAN WITHOUT flipping a blockSpike/farSpike, so it is the tier-pop
 *   discriminator the other two miss. The bar is calibrated against the tier-hide
 *   positive control (--popStep/--popTier): hiding a tier mid-walk scores ~11 while
 *   blockSpike/farSpike stay ~1.0; a clean settled squarebug walk scores ~0.7
 *   (near-field parallax + the odd 4-patch stream-in, per-step floor ~0.26, patch
 *   diff empty). 3.0 sits between the two so a real pop fails and parallax passes.
 *   regionStepSettled counts only steps whose telemetry shows buildsPerS ~ 0;
 *   settleAndHold now warms the field to full (579 patches) before the walk, so
 *   regionStepMax == regionStepSettled unless the walk streams grass ahead. */
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { fileURLToPath } from 'node:url';
import {
  flag, CONVERGED, SETTLE, churnQuietExpr, startStaticServer,
  launchChrome, closeChrome, openStrandPage
} from './lib/harness.mjs';
import { savePng } from './lib/capture.mjs';
import {
  ringStep, labDist, walkRoute, bandChange,
  frameMeanLab, rollingMedian, RING_PAGE, farBandChange, regionLuma
} from './lib/seam.mjs';
import { plotProfile, frameStrip, writeDiag } from './lib/seam_plot.mjs';
import { seaCams } from './lib/seam_sea.mjs';
import { ringBins } from './lib/ringBins.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const LABEL = arg('--label', 'seam');
const CAMS = JSON.parse(fs.readFileSync(arg('--cams', 'seam_cams.json'), 'utf8'));
const camByName = Object.fromEntries(CAMS.map((c) => [c.name, c.cam]));
const OUT = arg('--out', 'shots/seam/run');
const RES = arg('--res', '1920x1080');
const WRES = arg('--walkRes', '1280x720');
/* The band-mean-step rect (walk-frame px, x0,y0,x1,y1). Default is the crest
 * band where the tier boundary sits in the squarebug walk; run
 * the walk at --walkRes 1280x800 to match the committed ab5 evidence frames. */
const REGION = arg('--region', '320,106,900,213').split(',').map(Number);
const SEED = arg('--seed', '7');
const QUERY = arg('--query', '');
const GRID = Number(arg('--grid', '4'));
const MAXD = Number(arg('--maxDist', '250'));
const TOL = Number(arg('--tol', '12'));
const MINPX = Number(arg('--minPx', '200'));
/** The gate's fixed sampling window, shared by ring and linab. */
const sampleBins = (page, platePath) =>
  ringBins(page, platePath, { grid: GRID, maxDist: MAXD, minPx: MINPX });
const MODES = arg('--modes', 'ring,walk').split(',');
const LINAB_CAMS = arg('--linab', 'ref01;user2;squarebug').split(';').filter(Boolean);
const SHOT_STEP = Number(arg('--shotStep', '60'));
const WSTEP = Number(arg('--walkStep', '0.25'));
const WDIST = Number(arg('--walkDist', '30'));
/* Frames to run after each setPose before the screenshot. The user's ab4 repro
 * ran 30/step; a rebuild fires on a distance threshold but the sim needs enough
 * frames to process it, so a short hold can step PAST the rebuild frame. */
const WFRAMES = Number(arg('--walkFrames', '8'));
const WROUTES = arg('--walkRoutes', 'user2;ref01').split(';');
/* A named walk route may carry its own distance: `name:dist` (metres). The
 * square-block repro (seam_cams `squarebug`) is only 2.6 m, so it must not walk
 * the default 30 m past the pop. Absent `:dist`, use --walkDist. */
const parseRoute = (spec) => {
  const k = spec.lastIndexOf(':');
  if (k < 0) return [spec, WDIST];
  return [spec.slice(0, k), Number(spec.slice(k + 1)) || WDIST];
};
const STRIP = Number(arg('--stripCount', '12'));
/* Positive control: at walk step --popStep, hide grass tier
 * --popTier for the rest of the route. The pop is a genuine transient, so the
 * step-to-step metric MUST spike at exactly that step; if it does not, the
 * metric is blind to a local far-band pop. -1 = control off. */
const POP_STEP = Number(arg('--popStep', '-1'));
const POP_TIER = Number(arg('--popTier', '3'));
/* Reproduction hook: force a grass rebuild at this walk step (the ab4 wedge is
 * a rebuild re-tier, and a 2.6 m walk does not always cross rebuildDistM from
 * the last-rebuild anchor, so a natural rebuild is not guaranteed). The step's
 * frame is post-rebuild and the step before is pre-rebuild, so globalStep at
 * this step is the pop. -1 = off (natural triggers only). */
const FORCE_REBUILD = Number(arg('--forceRebuildAt', '-1'));
/* 1b diagnosis: save a frame+diff composite for the N walk steps with the
 * highest globalStep (whole-frame mean colour jump), so a colour jump can be
 * opened and its cause named. 0 = off. */
const KEEP_TOP = Number(arg('--keepTop', '0'));
/* The far band the blockSpike metric restricts to (metres of ground distance),
 * and the per-step telemetry probe for naming a globalStep cause. */
const FARLO = Number(arg('--farLo', '40'));
const FARHI = Number(arg('--farHi', '120'));
const FARSTEP = Number(arg('--farMarch', '8'));
/* Per-pixel change threshold (sum of |dR|+|dG|+|dB|, 0-765). The whole-field
 * grass recolour nudges every blade by ~15-30; a blade appearing/disappearing
 * swings a pixel ~200. 45 sits between them so a pop counts and the settle does
 * not (calibrated by the tier-hide positive control). */
const FARTOL = Number(arg('--farTol', '45'));
const PROBE = arg('--probe', '') !== '';
const BANDS = JSON.parse(arg('--bands', '[{"name":"card","lo":8,"hi":12},{"name":"far","lo":75,"hi":110}]'));

const [VW, VH] = RES.split('x').map(Number);
const [WW, WH] = WRES.split('x').map(Number);
const VP = { width: VW, height: VH, deviceScaleFactor: 1 };
const WVP = { width: WW, height: WH, deviceScaleFactor: 1 };
const log = (...a) => console.error('[seam]', ...a);
fs.mkdirSync(OUT, { recursive: true });

const frames = (n) => `(async () => { for (let i = 0; i < ${n}; i++) await new Promise((r) => requestAnimationFrame(r)); })()`;
const FULL_QUERY = `bench=1&seed=${SEED}&quality=high${QUERY}`;
/** Parse "x,z,y,yaw,pitch,tHours" into the Pose setPose needs. y IS kept (ring
 * cams are fixed viewpoints); timeOfDay is hours/24 like walkRoute; the raw string is a no-op (POSES[raw] undefined -> currentPose). */
const poseOfRing = (cam) => {
  const [x, z, y, yaw, pitch, tHours] = cam.split(',').map(Number);
  return { x, z, y, yaw, pitch, timeOfDay: tHours / 24 };
};

/** The golden settle+hold (bench/remote/golden.mjs shootCam): warm the cover
 * worker (30 app frames), settle, drain churn, re-sample, then warm+settle+drain
 * AGAIN - a churn-quiet wait alone races the pre-refill gap and leaves the field
 * nearly empty, so the walk would measure the cold-load ramp, not steady walking. */
async function settleAndHold(page) {
  const warm = async (n) => {
    const f0 = await page.evaluate('window.__STRAND.info().frame');
    await page.waitForFunction(`window.__STRAND.info().frame > ${f0} + ${n}`, { timeout: 120000 }).catch(() => log('warmup timeout'));
  };
  await warm(30);
  await page.waitForFunction(SETTLE, { timeout: 240000, polling: 250 }).catch(() => log('settle timeout'));
  await page.waitForFunction(churnQuietExpr(2500), { timeout: 30000, polling: 500 }).catch(() => log('churn-quiet timeout'));
  await page.evaluate('window.__STRAND.resampleGrass()');
  await warm(30);
  await page.waitForFunction(SETTLE, { timeout: 240000, polling: 250 }).catch(() => log('resample-settle timeout'));
  await page.waitForFunction(churnQuietExpr(2500), { timeout: 60000, polling: 500 }).catch(() => log('resample-quiet timeout'));
  await page.evaluate(`window.__STRAND.holdAt(${SHOT_STEP})`);
  await page.evaluate(frames(4));
}

/** (A) Ring: one page, every cam. March for distance, plate for colour, pair into
 * a distance-Lab profile, plot it, and record ringStep. */
async function ringCams(browser, url) {
  const res = await openStrandPage(browser, { url, query: FULL_QUERY, viewport: VP, gotoTimeout: 180000, readyTimeout: 180000, onError: (t, m) => { if (!m.includes('meansΔ')) log('pageerr', t, m); } });
  const page = res.page;
  const errors = res.errors.filter((m) => !m.includes('meansΔ'));
  const rows = [];
  for (const { name, cam, cam2 } of CAMS) { if (cam2) continue; // sea-pop cams: sea mode only
    await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(poseOfRing(cam))})`);
    await page.waitForFunction(CONVERGED, { timeout: 240000 }).catch(() => log('converge timeout', name));
    await settleAndHold(page);
    const camPos = await page.evaluate('(() => { const p = window.__APP.camera.position; return [ +p.x.toFixed(1), +p.y.toFixed(1), +p.z.toFixed(1) ]; })()');
    const plate = path.join(OUT, `${name}_plate.png`);
    const { bins, hits, scale } = await sampleBins(page, plate);
    const step = ringStep(bins, BANDS);
    plotProfile(bins, BANDS, path.join(OUT, `${name}.png`), { title: name });
    fs.writeFileSync(path.join(OUT, `${name}.json`),
      JSON.stringify({ cam: name, camStr: cam, camPos, query: QUERY, res: RES, grid: GRID, hits, scale, bins, ringStep: step, consoleErrors: errors }, null, 2));
    log('ring', name, 'cam', camPos.join(','), 'hits', hits, 'bins', bins.length, 'ringStep', step.overall.toFixed(2), '@', step.at);
    rows.push({ cam: name, camPos, hits, scale, bins: bins.length, ringStep: +step.overall.toFixed(2), at: step.at, byBand: step.byBand });
  }
  await page.close();
  return { rows, errors: errors.length };
}

/** (A/B) Form-window colour A/B. One page: plate each cam's field with the
 * curved->flat form blend ON (the form-window colour fix, uFormLin = [0.6 b_n, b_n]), then push
 * uFormLin past farM so `smoothstep` saturates to 0 (linT = 0, blend OFF) and
 * re-plate. Same boot, same pose, same baked field, so the per-bin Lab delta IS
 * the fix's colour effect and the far (tier-2 flat) bins MUST read ~0 - a
 * non-zero far delta would mean the blend touches flat blades (a bug). The
 * `linab_<cam>_on/off.png` plates are pixel-diffable for a localized map. */
async function linAb(browser, url, camNames) {
  const res = await openStrandPage(browser, { url, query: FULL_QUERY, viewport: VP, gotoTimeout: 180000, readyTimeout: 180000, onError: (t, m) => { if (!m.includes('meansΔ')) log('pageerr', t, m); } });
  const page = res.page;
  const rows = [];
  for (const name of camNames) {
    const cam = camByName[name];
    if (!cam) { log('linab: unknown cam', name); continue; }
    await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(poseOfRing(cam))})`);
    await page.waitForFunction(CONVERGED, { timeout: 240000 }).catch(() => log('converge timeout', name));
    await settleAndHold(page);
    const on = await sampleBins(page, path.join(OUT, `linab_${name}_on.png`));
    /* Stash the real window once, push it past farM (linT -> 0), and force one
     * fresh render so the compositor shows the blend-off frame. */
    const mats = await page.evaluate('(() => { let n = 0; window.__APP.scene.traverse((o) => { const u = o.material && o.material.uniforms && o.material.uniforms.uFormLin; if (u) { if (!u.__orig) u.__orig = u.value.clone(); u.value.set(1e6, 1e6 + 1); n++; } }); window.__APP.renderer.render(window.__APP.scene, window.__APP.camera); return n; })()');
    await page.evaluate(frames(2));
    const off = await sampleBins(page, path.join(OUT, `linab_${name}_off.png`));
    await page.evaluate('(() => { window.__APP.scene.traverse((o) => { const u = o.material && o.material.uniforms && o.material.uniforms.uFormLin; if (u && u.__orig) u.value.copy(u.__orig); }); })()');
    await page.evaluate(frames(2));
    fs.writeFileSync(path.join(OUT, `linab_${name}.json`),
      JSON.stringify({ cam: name, mats, on: on.bins, off: off.bins, hitsOn: on.hits, hitsOff: off.hits }, null, 2));
    log('linab', name, 'mats', mats, 'hits', on.hits, '/', off.hits);
    rows.push({ cam: name, mats, hitsOn: on.hits, hitsOff: off.hits });
  }
  await page.close();
  return rows;
}

/** Per-step metrics between two consecutive settled walk frames: the whole-band
 * block change, the far-band (40-120 m) block change, and the whole-frame Lab
 * step, and the crest-band luma step. `farGrid` is this step's decoded
 * ray-march ground-distance grid; `prevRegion`/`region` are the band luma means. */
function stepMetrics(i, prev, cur, prevMean, mean, farGrid, prevRegion, region) {
  const bc = bandChange(prev, cur, { tol: TOL, frac: 0.6, block: 32 });
  const fb = farBandChange(prev, cur, farGrid, { lo: FARLO, hi: FARHI, tol: FARTOL, block: 32 });
  return { i, share: +bc.share.toFixed(4), maxBlockShare: +bc.maxBlockShare.toFixed(3), atCol: bc.maxCol, atRow: bc.maxRow, farShare: +fb.share.toFixed(4), farBlockShare: +fb.maxBlockShare.toFixed(3), farCol: fb.maxCol, farRow: fb.maxRow, farPx: fb.farPx, globalStep: +labDist(prevMean, mean).toFixed(3), regionStep: +(region - prevRegion).toFixed(3) };
}

/** Turn the per-step block shares into spikes (each vs a rolling median over the
 * route) and report the maxima plus the worst step (by far-band spike). Mutates
 * each step with blockSpike/farSpike. */
function finalizeSpikes(steps) {
  const med = rollingMedian(steps.map((s) => s.maxBlockShare), 9);
  const fmed = rollingMedian(steps.map((s) => s.farBlockShare), 9);
  steps.forEach((s, k) => {
    s.blockSpike = +(s.maxBlockShare / (med[k] + 1e-6)).toFixed(2);
    s.farSpike = +(s.farBlockShare / (fmed[k] + 1e-6)).toFixed(2);
  });
  /* Steady-state band step: only steps whose telemetry shows buildsPerS ~ 0. The
   * cold-build ramp is wall-clock-timed; the seam question is steady walking. */
  const settled = steps.filter((s) => s.tele && s.tele.buildsPerS < 5);
  return {
    blockSpikeMax: steps.length ? Math.max(...steps.map((s) => s.blockSpike)) : 0,
    farSpikeMax: steps.length ? Math.max(...steps.map((s) => s.farSpike)) : 0,
    globalStepMax: steps.length ? Math.max(...steps.map((s) => s.globalStep)) : 0,
    regionStepMax: steps.length ? Math.max(...steps.map((s) => Math.abs(s.regionStep ?? 0))) : 0,
    regionStepSettled: settled.length ? +Math.max(...settled.map((s) => Math.abs(s.regionStep ?? 0))).toFixed(3) : +(steps.length ? Math.max(...steps.map((s) => Math.abs(s.regionStep ?? 0))) : 0).toFixed(3),
    settledSteps: settled.length,
    worst: steps.length ? steps.reduce((m, s) => (s.farSpike > m.farSpike ? s : m)) : null
  };
}

/** Walk waypoints for a route spec. `ab:A-B` lerps the exact two-point line
 * between two named cams (the user's ab4 repro, whose path is NOT along the
 * view yaw); a bare cam name walks `dist` metres along its yaw at --walkStep. */
function buildRoute(name, dist) {
  if (name.startsWith('ab:')) {
    const [na, nb] = name.slice(3).split('-');
    const a = poseOfRing(camByName[na]);
    const b = poseOfRing(camByName[nb]);
    const n = Math.max(1, Math.round(dist / WSTEP));
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t,
        yaw: a.yaw, pitch: a.pitch, timeOfDay: a.timeOfDay });
    }
    return out;
  }
  const b = camByName[name].split(',').map(Number);
  return walkRoute(b[0], b[1], b[3], b[4], b[5], WSTEP, dist);
}

/* Decode a ray-march grid the page returned as base64 Float32 (row-major). */
function decodeGrid(b64, cols, rows) {
  const buf = Buffer.from(b64, 'base64');
  return new Float32Array(buf.buffer, buf.byteOffset, cols * rows);
}

/** (B) Walk: one page, one route. Freeze wind at the start, step along yaw, diff
 * consecutive settled frames for globalStep (whole mean) and blockSpike (band). */
async function walkOne(browser, url, name, dist = WDIST) {
  const wps = buildRoute(name, dist);
  const res = await openStrandPage(browser, { url, query: FULL_QUERY, viewport: WVP, gotoTimeout: 180000, readyTimeout: 180000, onError: (t, m) => { if (!m.includes('meansΔ')) log('pageerr', t, m); } });
  const page = res.page;
  const errors = res.errors.filter((m) => !m.includes('meansΔ'));
  await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(wps[0])})`);
  await page.waitForFunction(CONVERGED, { timeout: 180000 }).catch(() => log('walk converge timeout', name));
  await settleAndHold(page);
  /* Bench probe: watch every drawn patch's per-instance fields across rebuilds,
   * so the walk step where a patch changes colour can be matched to the field
   * that flipped (tier/quality/normal/curv/atlas-block) - the square-block bug. */
  if (PROBE) await page.evaluate('window.__STRAND.benchPatchLog(true)');
  const steps = [];
  const keep = [];
  const stripFrames = [];
  const stripEvery = Math.max(1, Math.ceil(wps.length / STRIP));
  let prev = null;
  let prevMean = null;
  let prevRegion = null;
  const backend = await page.evaluate('window.__STRAND.info().gpuBackend');
  for (let i = 0; i < wps.length; i++) {
    await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(wps[i])})`);
    if (i === POP_STEP) await page.evaluate(`window.__STRAND.benchHideTier(${POP_TIER}, true)`);
    if (i === FORCE_REBUILD) await page.evaluate('window.__STRAND.forceRebuild()');
    await page.evaluate(frames(WFRAMES));
    /* Drain what changed in this step's rebuild: the patch (world centre) and the
     * per-instance field that flipped. Non-empty only on the step a patch changes. */
    const patchChanges = PROBE ? await page.evaluate('window.__STRAND.benchPatchDiff()') : null;
    const fp = path.join(OUT, `_w_${name}_${String(i).padStart(3, '0')}.png`);
    await savePng(page, backend, fp);
    const cur = PNG.sync.read(fs.readFileSync(fp));
    fs.rmSync(fp);
    const mean = frameMeanLab(cur);
    const region = regionLuma(cur, REGION);
    if (i % stripEvery === 0) stripFrames.push(cur);
    /* The far-band metric needs this step's ground-distance grid; the ray-march
     * reads the live camera, so it is re-run every step as the camera walks. */
    const march = await page.evaluate(`${RING_PAGE}(${JSON.stringify({ grid: FARSTEP, maxDist: FARHI + 40 })})`);
    const farGrid = { cols: march.cols, rows: march.rows, grid: march.grid, dist: decodeGrid(march.dist, march.cols, march.rows) };
    let tele = null;
    if (PROBE) tele = await page.evaluate('(() => { const i = window.__STRAND.info(); const g = i.grass || {}; const o = {}; window.__APP.scene.traverse((m) => { if (m.isMesh && m.visible && m.geometry && m.geometry.isInstancedBufferGeometry && m.geometry.instanceCount > 0) { const n = m.geometry.name || m.name; o[n] = [m.geometry.instanceCount, m.geometry.drawRange.count]; } }); return { blades: g.blades, patches: g.patches, drawn: g.drawn, noColour: g.noColour, buildsPerS: g.buildsPerS, evictPerS: g.evictionsPerS, atlasKB: g.atlasUploadKB, pending: i.pending, inFlight: i.inFlight, uploaded: i.uploaded, macroMs: i.macroMs, macroReady: i.macroReady, meshes: o }; })()');
    if (prev) {
      const step = stepMetrics(i, prev, cur, prevMean, mean, farGrid, prevRegion, region);
      if (tele) step.tele = tele;
      if (patchChanges && patchChanges.length) step.patchChanges = patchChanges;
      steps.push(step);
      if (KEEP_TOP > 0) {
        /* Rank the diag frames by the WORST of the whole-frame step and the
         * crest-band step, so a faint band pop (regionStep) that globalStep
         * misses still gets an a/b composite to name its cause. */
        const bandStep = Math.abs(region - prevRegion);
        keep.push({ i, globalStep: labDist(prevMean, mean), bandStep, a: prev, b: cur });
        keep.sort((p, q) => Math.max(q.globalStep, q.bandStep) - Math.max(p.globalStep, p.bandStep));
        if (keep.length > KEEP_TOP) keep.length = KEEP_TOP;
      }
    }
    prev = cur;
    prevMean = mean;
    prevRegion = region;
  }
  await page.close();
  const { blockSpikeMax, farSpikeMax, globalStepMax, regionStepMax, regionStepSettled, settledSteps, worst } = finalizeSpikes(steps);
  const popControl = POP_STEP >= 0 ? steps.find((s) => s.i === POP_STEP) ?? null : null;
  for (const k of keep) writeDiag(path.join(OUT, `diag_${name}_${String(k.i).padStart(3, '0')}.png`), k.a, k.b);
  frameStrip(stripFrames, path.join(OUT, `walk_${name}.png`), { frameW: 360, count: STRIP });
  fs.writeFileSync(path.join(OUT, `walk_${name}.json`),
    JSON.stringify({ route: name, query: QUERY, stepM: WSTEP, distM: WDIST, waypoints: wps.length, farBand: [FARLO, FARHI], region: REGION, popStep: POP_STEP >= 0 ? POP_STEP : null, popTier: POP_TIER, popControl, kept: keep.map((k) => ({ i: k.i, globalStep: +k.globalStep.toFixed(3), bandStep: +k.bandStep.toFixed(3) })), blockSpikeMax, farSpikeMax, globalStepMax, regionStepMax, regionStepSettled, settledSteps, worst, steps, consoleErrors: errors }, null, 2));
  log('walk', name, 'steps', steps.length, 'blockSpike', blockSpikeMax.toFixed(2), 'farSpike', farSpikeMax.toFixed(2), 'globalStep', globalStepMax.toFixed(3), 'regionStep', regionStepMax.toFixed(3), `settled(${regionStepSettled.toFixed(3)}/${settledSteps})`, POP_STEP >= 0 ? `POP@${POP_STEP}(tier ${POP_TIER}) farSpike ${popControl ? popControl.farSpike : 'n/a'} blockSpike ${popControl ? popControl.blockSpike : 'n/a'} worstFarAt ${worst ? worst.i : '-'}` : '');
  return { route: name, steps: steps.length, blockSpikeMax: +blockSpikeMax.toFixed(2), farSpikeMax: +farSpikeMax.toFixed(2), globalStepMax: +globalStepMax.toFixed(2), regionStepMax: +regionStepMax.toFixed(2), regionStepSettled: +regionStepSettled.toFixed(3), settledSteps, worstAt: worst ? worst.i : null, worstShare: worst ? worst.farShare : 0, popStep: POP_STEP >= 0 ? POP_STEP : null, popFarSpike: popControl ? popControl.farSpike : null, popBlockSpike: popControl ? popControl.blockSpike : null, popIsWorstFar: !!(worst && popControl && worst.i === popControl.i) };
}

const server = await startStaticServer({ root: ROOT });
const browser = await launchChrome({ gpu: 'webgl' });
let ring = { rows: [], errors: 0 };
const walk = [];
const linab = [];
const sea = [];
try {
  if (MODES.includes('ring')) ring = await ringCams(browser, server.url);
  if (MODES.includes('walk')) for (const spec of WROUTES) { if (!spec) continue; const [nm, dist] = parseRoute(spec); walk.push(await walkOne(browser, server.url, nm, dist)); }
  if (MODES.includes('linab')) linab.push(...await linAb(browser, server.url, LINAB_CAMS));
  if (MODES.includes('sea')) sea.push(...await seaCams(browser, server.url, CAMS.filter((c) => c.cam2), { query: FULL_QUERY, viewport: VP, out: OUT, log }));
} finally {
  await closeChrome(browser);
  await server.close();
}
const summary = { label: LABEL, query: QUERY, res: RES, walkRes: WRES, seed: SEED, grid: GRID, maxDist: MAXD, tol: TOL, shotStep: SHOT_STEP, walkStep: WSTEP, walkDist: WDIST, bands: BANDS, ring: ring.rows, ringErrors: ring.errors, walk, linab, sea };
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
for (const r of ring.rows) {
  const bands = Object.entries(r.byBand).map(([k, v]) => ` ${k} ${(+v).toFixed(2)}`).join('');
  console.log(`ring ${r.cam.padEnd(9)} bins ${String(r.bins).padStart(3)} hits ${String(r.hits).padStart(6)} ringStep ${String(r.ringStep).padStart(6)} @${r.at}m${bands}`);
}
for (const w of walk) console.log(`walk ${w.route.padEnd(9)} steps ${String(w.steps).padStart(3)} blockSpike ${String(w.blockSpikeMax).padStart(6)} globalStep ${String(w.globalStepMax).padStart(6)} regionStep ${String(w.regionStepMax).padStart(6)} settled ${String(w.regionStepSettled).padStart(6)}/${String(w.settledSteps).padStart(2)} worst@${w.worstAt} share ${w.worstShare}`);
if (ring.errors) console.log(`ring console errors: ${ring.errors}`);
console.log(JSON.stringify(summary));
