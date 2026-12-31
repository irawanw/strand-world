/* gpu_segments.mjs — runs ON the 3060 box, driven by tools/pl_gpu_segments.mjs.
 * Purpose: the frame's GPU milliseconds PER SEGMENT, so the next optimisation is
 * chosen by measurement ("sky/clouds vs grass vs terrain") instead of a story.
 * Method: `__STRAND.startGpuSweep(n)` hides one drawing system per window of n
 * frames and names the main scene-draw query after the hidden system, so
 * `main` (nothing hidden) minus `main:<system>` is that system's cost inside the
 * single renderer.render call. The sea's own passes are named segments and need
 * no hiding. Queries are read back 3 frames late (gpuTimer.ts), so no stall.
 * Inputs: `--res`, `--quality`, `--seed`, `--poses`, `--frames`, `--passFrames`,
 * `--vsync`, `--query`.
 * Output: pure JSON on stdout (diagnostics on stderr); Chrome is killed on exit.
 * Camera poses SETTLE (the shot harness's convergence predicate) before each
 * sweep, because a streaming camera measures streaming, not drawing.
 * How to change safely: one query per frame is what makes the spans trustworthy
 * — do not add a second query to the hide-sweep window. Shared boot/server/Chrome
 * steps live in lib/harness.mjs. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flag, CONVERGED, GPU_REPORT_POLL, startStaticServer, launchChrome, closeChrome, openStrandPage, waitForFrameAbove } from './lib/harness.mjs';

const argv = process.argv.slice(2);
const [WIDTH, HEIGHT] = flag(argv, '--res', '1920x1080').split('x').map(Number);
const QUALITY = flag(argv, '--quality', 'high');
const SEED = flag(argv, '--seed', '7');
// The pose list separates with `,` OR `;`. bench.mjs uses `;`; this tool
// historically used `,`, so a caller who copies the `;` convention silently
// gets ONE spec whose coords `.split(':')` NaN (timeOfDay -> NaN). Accept both.
const POSES = flag(argv, '--poses', 'veg_walk,veg_grove,sea_shore,vista').split(/[;,]/).filter(Boolean);
const FRAMES = Number(flag(argv, '--frames', '20'));
const VSYNC = flag(argv, '--vsync', 'off');
const QUERY = flag(argv, '--query', '');
const PASS_FRAMES = Number(flag(argv, '--passFrames', '30'));
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const log = (...a) => console.error('[gpu_segments]', ...a);

/** Frames (steady state, nothing hidden) that measure the per-pass table: every
 * segment gets its own query there. Those numbers are NOT the frame cost: several
 * queries in one frame each pay their own barrier, so the sum over-reads. */
async function waitForFrames(page, n) {
  const f0 = await page.evaluate('window.__STRAND.info().appFrames');
  const t0 = Date.now();
  await page.waitForFunction(`window.__STRAND.info().appFrames >= ${f0 + n}`, {
    timeout: 300000
  });
  const f1 = await page.evaluate('window.__STRAND.info().appFrames');
  return +(((f1 - f0) / ((Date.now() - t0) / 1000)).toFixed(1));
}

/** Wait for the GPU queries that closed during the sweep to land page-side. The
 * page polls its own frame loop, so one round-trip per frame would be slow and
 * race; stop at 90 frames so a driver that never answers cannot hang the run. */
const readbackSweep = (page) => page.evaluate(GPU_REPORT_POLL);

/** Pose spec: a name from the app table, or `name@x:z:y:yaw:pitch:tHours` for
 * an explicit camera (the golden cams are cam URLs, not named poses). COLON-
 * separated inside the spec because --poses splits on commas. */
function parsePose(spec) {
  const at = spec.indexOf('@');
  if (at < 0) return { name: spec, arg: `'${spec}'` };
  const [x, z, y, yaw, pitch, t] = spec.slice(at + 1).split(':').map(Number);
  const pose = { x, z, y, yaw, pitch, timeOfDay: t / 24 };
  return { name: spec.slice(0, at), arg: JSON.stringify(pose) };
}

/** Measure one pose: pass window, hide-sweep, readback, frame-rate and calls. */
async function measurePose(page, spec) {
  const { name, arg } = parsePose(spec);
  await page.evaluate(`window.__STRAND.setPose(${arg})`);
  await page.waitForFunction(CONVERGED, { timeout: 180000 });
  await page.evaluate('window.__STRAND.resetGpu()');
  const passFps = await waitForFrames(page, PASS_FRAMES);
  const passInfo = await page.evaluate('window.__STRAND.info()');
  await page.evaluate('window.__STRAND.resetGpu()');
  const states = await page.evaluate(`window.__STRAND.startGpuSweep(${FRAMES})`);
  const need = states.length * FRAMES + 8; // +8: the readback lag of the last window
  const t0 = Date.now();
  const f0 = await page.evaluate('window.__STRAND.info().appFrames');
  await page.waitForFunction(`window.__STRAND.info().appFrames >= ${f0 + need}`, {
    timeout: 300000
  });
  const fps = +(
    ((await page.evaluate('window.__STRAND.info().appFrames')) - f0) /
    ((Date.now() - t0) / 1000)
  ).toFixed(1);
  const rep = await readbackSweep(page);
  await page.evaluate('window.__STRAND.stopGpuSweep()');
  const calls = await page.evaluate('window.__STRAND.info().calls');
  log(name, 'states', states.length, 'fps', fps, 'calls', calls);
  return {
    states,
    segments: rep.segments,
    outstanding: rep.outstanding,
    lost: rep.lost,
    fps,
    calls,
    callsPerState: rep.calls,
    passFps,
    passSegments: passInfo.gpu,
    cpuMs: { frame: passInfo.cpuFrameMs, render: passInfo.cpuRenderMs }
  };
}

const server = await startStaticServer({ root: DIST });
const browser = await launchChrome({
  gpu: 'webgl',
  uncapped: VSYNC !== 'on',
  extra: ['--enable-unsafe-swiftshader']
});

let out;
try {
  const { page, url } = await openStrandPage(browser, {
    url: server.url,
    query: `bench=1&seed=${SEED}&quality=${QUALITY}${QUERY}`,
    viewport: { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 },
    consoleLevels: [],
    onError: (type, message) => {
      if (type === 'pageerror') log('pageerror', message);
    }
  });
  log('goto', url);
  await waitForFrameAbove(page, 150);
  const gpu = await page.evaluate(`
    (() => {
      const gl = document.querySelector('canvas').getContext('webgl2');
      const d = gl && gl.getExtension('WEBGL_debug_renderer_info');
      return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'unknown';
    })()`);

  const poses = {};
  for (const pose of POSES) poses[parsePose(pose).name] = await measurePose(page, pose);
  out = {
    gpu,
    res: `${WIDTH}x${HEIGHT}`,
    quality: QUALITY,
    seed: Number(SEED),
    framesPerState: FRAMES,
    vsync: VSYNC === 'on',
    poses
  };
} finally {
  await closeChrome(browser);
  await server.close();
}
process.stdout.write(`${JSON.stringify(out)}\n`);
