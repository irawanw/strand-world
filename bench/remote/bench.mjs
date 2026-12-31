/* bench.mjs — runs ON the 3060 box (~/strand-bench), driven by
 * tools/bench_remote.mjs over ssh. Purpose: measure the build on the real
 * GPU (RTX 3060 @ 100 W) headless: ANGLE/Vulkan Chrome, scripted camera
 * flight, JSON result on stdout.
 * Usage: node bench.mjs [--res 1920x1080] [--quality high] [--seconds 20]
 *        [--seed 7] [--shots] [--shotPoses open_ocean,sea_level,breakers]
 *        [--gpu webgl|webgpu] [--poses walk_path,vista --poseSeconds 5]
 *        [--query "&pose=rain_ground&rain=0.85"] [--cam x,z,y,yaw,pitch,tHours]
 * --cam boots the EXACT camera (`?cam=`), and a --poses/--shotPoses entry of
 *   the form `cam:x,z,y,yaw,pitch,tHours` measures/photographs that view as a still
 *   row - the user's pasted view becomes a first-class bench pose.
 * --gpu picks the backend the app is asked to boot (`?gpu=webgpu`, PLAN.md "WG").
 *   A webgpu run also sets the WebGPU Chrome flags: headless Ozone asks the Vulkan
 *   loader for VK_EXT_headless_surface, which the NVIDIA ICD lacks, so Chrome gives up
 *   on Vulkan entirely and Dawn offers only SwiftShader - `--disable-vulkan-surface`
 *   is what makes the real adapter appear (see bench/remote/wg_probe.mjs).
 * --poses measures p50/p95/p99 at each STILL pose after the flight (the baseline
 *   table, and the per-step gate): the camera converges, then samples --poseSeconds of
 *   frames. `gpuMs` per pose is the same window's GPU segments.
 * --query appends extra app URL parameters (a weather preset, a pose) so one
 * build can be measured in the state that costs the most; it must start with &.
 * --shotPoses picks the --shots poses (default default,side,wide); each one waits up
 * to 15 s for the streaming to converge before its PNG. WebGL plates are
 * page.screenshot; WebGPU plates are a readback of the presented frame, because a
 * headless WebGPU canvas is not composited under the documented flag set.
 * Contract: stdout is pure JSON (diagnostics go to stderr); shots (with
 * --shots) are written to ~/strand-bench/shots/ for the local side to rsync
 * back, with their gate state in the JSON's `shotInfo`. Chrome is ALWAYS killed on
 * exit; total runtime <= seconds + 15 s per shot pose + 60 s.
 * How to change safely: keep the JSON keys stable - bench/HISTORY.md rows
 * read them. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// One source for argv, static serving, Chrome launch and page readiness. Chrome GPU
// flags come through launchChrome() -> chrome-flags.mjs, never a drive-by edit here.
import {
  flag,
  startStaticServer,
  launchChrome,
  closeChrome,
  openStrandPage,
  waitForFrameAbove
} from './lib/harness.mjs';
import { runFlight } from './lib/flightRun.mjs';
import { captureShotPoses } from './lib/shotCapture.mjs';
import { dumpWgsl } from './lib/wgslDump.mjs';
import { sampleTelemetry } from './lib/benchTelemetry.mjs';

const argv = process.argv.slice(2);
/** Flag lookup; accepts the dashed or bare form. */
const arg = (name, dflt) => flag(argv, name, dflt);
const SHOTS = argv.includes('--shots');
/* Proof: sample the LIVE app every second while the flight runs
 * (the flight row alone is one endpoint info(), and the endpoint is a pose), and write
 * PNGs of the moving route at t=5/10/15 s into the shots dir. */
const FLIGHT_SHOTS = argv.includes('--flightShots');
const SHOT_POSES = (() => {
  const raw = arg('--shotPoses', 'default,side,wide');
  if (!raw.includes(';') && raw.startsWith('cam:')) return [raw]; // ONE cam: spec (commas are fields)
  return (raw.includes(';') ? raw.split(';') : raw.split(',')).filter(Boolean);
})();
/* Seed-stability gate: plates are captured at a FROZEN
 * sim step. stepTo alone is not enough - the rAF loop keeps stepping to
 * whatever the wall clock reaches before the screenshot (measured: 27-36 %
 * pixel diff between two runs of ONE build). holdAt(N) steps to exactly N
 * synchronously and freezes every later step, so two runs are pixel-comparable.
/* The settle-first flow (CONVERGED + persistent churn-quiet) burns
 * ~30-45 s of LIVE steps (~2000-2700) before the freeze, so SHOT_STEP must sit
 * ABOVE that budget: if the live phase already passed it, holdAt is a no-op and
 * the freeze lands on the wall-clock step, drifting uTime and the sway phase
 * between runs (25-32 % plate diff, a2x_g10/g11). 7200 = 120 s of sim. */
const SHOT_STEP = Number(arg('--shotStep', '7200'));
/* The teleport repro for the white-plate bug. With
 * --teleAway <pose> each shot pose is reached LIVE: setPose(away), run
 * --teleAwayS wall-clock seconds, setPose(back), run --teleBackS seconds, shoot.
 * No holdAt freeze in between (pass --shotStep 0) - this is what a walking
 * player does. Intended for a single --shotPoses entry. */
const TELE_AWAY = arg('--teleAway', '');
const TELE_AWAY_S = Number(arg('--teleAwayS', '20'));
const TELE_BACK_S = Number(arg('--teleBackS', '10'));
const DUP_SHOTS = argv.includes('--dup');
const [WIDTH, HEIGHT] = arg('--res', '1920x1080').split('x').map(Number);
const QUALITY = arg('--quality', 'high');
const SECONDS = Number(arg('--seconds', '20'));
const SEED = arg('--seed', '7');
// Normalized so `--query dan=0` cannot silently glue onto the previous URL
// parameter (gl_repro.mjs carries the same guard; 11-03 c1b_cost_off ran
// with forb ON because of exactly this).
const QUERY = (() => {
  const q = arg('--query', '');
  return q ? (q.startsWith('&') || q.startsWith('?') ? q : `&${q}`) : '';
})();
/** `?cam=` boot camera; '' keeps the default pose boot. */
const CAM = arg('--cam', '');
/** cam:<spec> -> the SAME Pose object the app builds from ?cam= (x,z,y,yaw,
 * pitch + hour->fraction), so a still row and a pasted URL agree. */
const camPose = (spec) => {
  const [x, z, y, yaw, pitch, tHours] = spec.split(',').map(Number);
  return { x, z, y, yaw, pitch, timeOfDay: tHours / 24 };
};
/** A pose entry is EITHER a registered pose name (`default`, `side`, `wide`, ...)
 * or a `cam:x,z,y,yaw,pitch,tHours` spec. A bare `name:x,z,...` (the comma form
 * WITHOUT the `cam:` prefix) used to be quoted as a pose name and the app fell
 * back to the flight-end camera - every row then measured the wrong cam with
 * sparse grass (g7f3 runs, 11-05). Fail loudly instead. */
const poseExpr = (p) => {
  if (p.startsWith('cam:')) return JSON.stringify(camPose(p.slice(4)));
  if (p.includes(',') || p.includes(':'))
    throw new Error(`bad pose entry "${p}": use a pose name or cam:x,z,y,yaw,pitch,tHours`);
  return `'${p}'`;
};
/** The ANGLE backend. `gl` reproduces the user's desktop
 * Chrome (default flags = ANGLE OpenGL on an NVIDIA desktop); the default
 * `vulkan` is what every existing row used. The row's `gpu` string is the
 * proof of which backend actually came up. */
const ANGLE = arg('--angle', 'vulkan');
/* `--trace` wraps the whole run in a Chrome trace
 * (`devtools.timeline` + the GPU/viz/cc categories) so the >50 ms frames can be
 * matched against glTexImage2D/glBufferData sizes and GPU-process waits
 * (WaitForToken/Fence/SwapBuffers). Written to trace.json next to bench.mjs;
 * tools/bench_remote.mjs --trace scps it back to bench/trace/. */
const TRACE = argv.includes('--trace');
const GPU = arg('--gpu', 'webgl') === 'webgpu' ? 'webgpu' : 'webgl';
/** Still-camera rows: '' = off, the flight alone is measured. A `cam:x,z,...`
 * spec contains commas, so a list that uses `cam:` entries separates with ';'
 * (plain name lists keep working with ','). */
const POSES = (() => {
  const raw = arg('--poses', '');
  if (!raw.includes(';') && raw.startsWith('cam:')) return [raw]; // ONE cam: spec (its commas are fields)
  return (raw.includes(';') ? raw.split(';') : raw.split(',')).filter(Boolean);
})();
const POSE_SECONDS = Number(arg('--poseSeconds', '5'));
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const SHOTS_DIR = path.join(path.dirname(ROOT), 'shots');
const log = (...a) => console.error('[bench]', ...a);
/* Housekeeping: the shots dir is shared between runs, and the wrapper pulls
 * every flat PNG in it into this round's folder - stale plates from older poses
 * then read as this round's output. Drop them before the first write. */
if (SHOTS || FLIGHT_SHOTS) {
  try {
    for (const f of fs.readdirSync(SHOTS_DIR)) {
      if (f.endsWith('.png')) fs.rmSync(path.join(SHOTS_DIR, f));
    }
  } catch {
    /* first run: no dir yet */
  }
}

const server = await startStaticServer({ root: ROOT });

// `uncapped`: a bench row must measure the frame, not the display. `?gpu=webgpu` is
// only an app-side switch, so a WebGL row and a WebGPU row never share a Chrome
// configuration by accident. `--enable-unsafe-swiftshader` allows a soft-rasteriser
// fallback on this box instead of a crash.
const browser = await launchChrome({
  gpu: GPU,
  uncapped: process.env.BENCH_UNCAPPED !== '0',
  angle: ANGLE,
  extra: ['--enable-unsafe-swiftshader']
});

let out;
/** Per-shot gate state, kept with the PNGs (see the SHOTS block). */
let shotInfo = [];
/** Still-pose rows: one entry per `--poses` pose (the per-step gate). */
const poseRows = {};
/* The shot harness's convergence predicate (tools/shots.mjs CONVERGED): every stream
 * that draws near the camera has filled its settle ring. A p50/p99 row sampled before
 * this measures the loader and the shader compiles, not the pose. */
const CONVERGED = [
  // A WebGPU run only converges what it DRAWS: it has no grass/scatter/tree/palm systems
  // yet, so waiting for them would time out. The terrain is back on that path, so a
  // WebGPU row waits for the tile stream exactly like WebGL (and for nothing else).
  "(window.__STRAND.info().gpuBackend.actual === 'webgpu' && (",
  'window.__STRAND.info().tiles === null || (',
  'window.__STRAND.info().tiles.pending === 0 && window.__STRAND.info().tiles.queued === 0 &&',
  'window.__STRAND.info().holes === 0 && window.__STRAND.info().inFlight === 0 &&',
  'window.__STRAND.info().heightErr < 0.05))) || (',
  'window.__STRAND.info().holes === 0 && window.__STRAND.info().pending === 0 &&',
  'window.__STRAND.info().inFlight === 0 && window.__STRAND.info().heightErr < 0.05 &&',
  'window.__STRAND.info().scatter.nearDone === true &&',
  'window.__STRAND.info().grass.nearDone === true &&',
  'window.__STRAND.info().bush.nearDone === true &&',
  'window.__STRAND.info().tree.nearDone === true &&',
  'window.__STRAND.info().palm.nearDone === true)',
].join(' ');
try {
  const traceStart = TRACE
    ? async (p) => {
        await p.tracing.start({
          // ssh cwd is the home dir, not strand-bench - pin the file next to this script.
          path: new URL('trace.json', import.meta.url).pathname,
          categories: [
            'devtools.timeline',
            'disabled-by-default-devtools.timeline',
            'disabled-by-default-devtools.timeline.frame',
            'benchmark',
            'gpu',
            'gpu.service',
            'viz',
            'cc',
            'disabled-by-default-gpu.service',
            'disabled-by-default-gpu.device',
            'toplevel'
          ]
        });
        log('tracing started -> trace.json');
      }
    : undefined;
  const { page, errors: consoleErrors, url } = await openStrandPage(browser, {
    url: server.url,
    query:
      `bench=1&seed=${SEED}&quality=${QUALITY}` +
      `${GPU === 'webgpu' ? '&gpu=webgpu' : ''}${CAM ? `&cam=${CAM}` : ''}${QUERY}`,
    viewport: { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 },
    consoleLevels: ['error'],
    onError: (type, message) => log(type === 'pageerror' ? 'pageerror' : 'console error:', message),
    beforeGoto: traceStart
  });
  log('goto', url);
  // 3 s warmup as a frame-count floor: shader compiles and JIT must be done.
  await waitForFrameAbove(page, 150);
  /* Which adapter really served the run. On the webgl path this is ANGLE's renderer
   * string; on the webgpu path it is the WebGPU adapter's, plus the backend the APP
   * reports (a `webgpu` request that still ran WebGL must read as such, not as a
   * WebGPU row). The adapter request retries: Dawn's first request after load can
   * return null while the GPU process finishes coming up. */
  const gpu = await page.evaluate(`
    (async () => {
      const c = document.querySelector('canvas');
      const gl = c && c.getContext('webgl2');
      if (gl) {
        const d = gl.getExtension('WEBGL_debug_renderer_info');
        return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'unknown';
      }
      if (!navigator.gpu) return 'no navigator.gpu';
      for (let i = 0; i < 10; i++) {
        const a = await navigator.gpu.requestAdapter();
        if (a) {
          const info = a.info ?? {};
          return ['webgpu', info.vendor, info.architecture, info.device, info.description]
            .filter(Boolean).join(' | ');
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      return 'no webgpu adapter';
    })()`);
  const backend = await page.evaluate('window.__STRAND.info().gpuBackend');
  const { flight, flightTrace, travelled, flightGrass, heapMB } = await runFlight({
    page,
    seconds: SECONDS,
    flightShots: FLIGHT_SHOTS,
    backend,
    shotsDir: SHOTS_DIR
  });
  /* Still-pose rows: set the pose, let every stream settle, then sample a window. The
   * flight above leaves the camera moving, so each pose is measured from rest. */
  for (const pose of POSES) {
    await page.evaluate(`window.__STRAND.setPose(${poseExpr(pose)})`);
    try {
      await page.waitForFunction(CONVERGED, { timeout: 120000 });
    } catch (e) {
      // the wait can fail fast for a reason that is NOT the stream: name it
      const cause = e && e.cause ? String(e.cause.message ?? e.cause) : '';
      log('converge wait error:', String(e && e.message ? e.message : e).slice(0, 300), '|', cause.slice(0, 300));
      // Name the term that never settled: a bare "timeout" has cost this project a day
      // of bisection more than once (the quads, then the tiles).
      const why = await page.evaluate(`(() => {
        const i = window.__STRAND.info();
        return {
          holes: i.holes, pending: i.pending, inFlight: i.inFlight,
          heightErr: i.heightErr,
          tiles: i.tiles && { p: i.tiles.pending, q: i.tiles.queued, total: i.tiles.total },
          grass: i.grass && i.grass.nearDone, scatter: i.scatter && i.scatter.nearDone,
          bush: i.bush && i.bush.nearDone, tree: i.tree && i.tree.nearDone,
          palm: i.palm && i.palm.nearDone
        };
      })()`);
      log('converge timeout at', pose, JSON.stringify(why));
    }
    const row = await page.evaluate(`window.__STRAND.sampleFrames(${POSE_SECONDS})`);
    const i = JSON.parse(await page.evaluate('JSON.stringify(window.__STRAND.info())'));
    poseRows[pose] = {
      ...row,
      // `gpuMs.main` is the main scene draw's GPU span; `scene` is its older alias in
      // some rows, so both are kept. `cpuFrameMs` is the wall EMA of the same window.
      gpuScene: row.gpuMs?.main ?? row.gpuMs?.scene ?? null,
      gpuSea: row.gpuMs?.['sea.sim'] ?? null,
      cpuFrameMs: i.cpuFrameMs,
      calls: i.calls,
      triangles: i.triangles,
      camX: +i.camX.toFixed(1),
      camZ: +i.camZ.toFixed(1),
      camY: +i.camY.toFixed(1)
    };
    log(`pose ${pose}: fps ${row.fps} p50 ${row.p50} p99 ${row.p99} gpu ${poseRows[pose].gpuScene}`);
  }

  if (SHOTS) {
    shotInfo = await captureShotPoses({
      page,
      poses: SHOT_POSES,
      poseExpr,
      converged: CONVERGED,
      dir: SHOTS_DIR,
      backend,
      log,
      shotStep: SHOT_STEP,
      teleAway: TELE_AWAY,
      teleAwayS: TELE_AWAY_S,
      teleBackS: TELE_BACK_S,
      dupShots: DUP_SHOTS
    });
    for (const e of consoleErrors.slice(0, 5)) log('console error:', e);
  }
  if (argv.includes('--wgsl')) {
    await dumpWgsl({ page, dir: path.join(SHOTS_DIR, 'wgsl'), log });
  }
  const tel = await sampleTelemetry(page);
  out = {
    ...flight,
    ...tel,
    // The backend the URL asked for vs the one that drew, plus the adapter the
    // pages actually got. `requested !== actual` is a FAILED WG step, not a detail.
    backend,
    flightGrass,
    flightTrace,
    flightDistM: +travelled.toFixed(1),
    gpuAdapter: gpu,
    quality: QUALITY,
    seed: Number(SEED),
    res: `${WIDTH}x${HEIGHT}`,
    angle: ANGLE,
    gpu,
    heapMB,
    // A console error (a failed WGSL/GLSL compile, a WebGPU validation error) must
    // be IN the row, not only on stdout: those are exactly the runs that die mid-capture.
    errors: consoleErrors.length,
    ...(consoleErrors.length > 0 ? { errorText: consoleErrors.slice(0, 5) } : {}),
    ...(Object.keys(poseRows).length > 0 ? { poses: poseRows } : {}),
    ...(SHOTS ? { shotInfo } : {})
  };
  if (TRACE) {
    try {
      await page.tracing.stop();
      log('tracing stopped, trace.json written');
    } catch (e) {
      log('tracing.stop failed:', String(e).slice(0, 120));
    }
  }
} finally {
  await closeChrome(browser);
  await server.close().catch(() => {});
}
process.stdout.write(JSON.stringify(out) + '\n');
