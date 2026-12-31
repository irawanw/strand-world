/* cpu_profile.mjs — runs ON the 3060 box, driven by tools/cpu_profile_remote.mjs.
 * Purpose: answer "where does a frame's CPU time go". Samples the main thread
 * and every page worker with Chrome's CDP Profiler over the bench flight route
 * (`window.__STRAND.runBench`), and records per-frame renderer counters plus the
 * app's own cpuFrameMs so a fat function can be matched to the frame that
 * produced it.
 * Inputs: `--seconds`, `--seed`, `--quality`, `--gpu`, `--intervalUs`, `--out`.
 * Output: one JSON summary line on stdout; the full profiles go to `--out` next
 * to this script for the local side to pull back. Diagnostics on stderr.
 * Invariants: one Chrome, closed on every path; the recorder is throttled to
 * 4 Hz because info() is not free and would otherwise profile itself.
 * How to change safely: the profile JSON is Chrome's CPU Profiler format
 * (nodes/samples/timeDeltas) and is read raw by the analyser — do not reshape
 * it here. The shared boot/server/Chrome steps live in lib/harness.mjs. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flag, startStaticServer, launchChrome, closeChrome, openStrandPage, waitForFrameAbove } from './lib/harness.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const [WIDTH, HEIGHT] = '1920x1080'.split('x').map(Number);
const QUALITY = flag(argv, '--quality', 'high');
const SECONDS = Number(flag(argv, '--seconds', '20'));
const SEED = flag(argv, '--seed', '7');
const EXTRA = flag(argv, '--extra', ''); // extra query, e.g. real=1 (the realism fly profile)
const GPU = flag(argv, '--gpu', 'webgl') === 'webgpu' ? 'webgpu' : 'webgl';
const INTERVAL_US = Number(flag(argv, '--intervalUs', '200'));
const OUT = flag(argv, '--out', 'cpu_profile.json');
const DIST = path.join(SCRIPT_DIR, 'dist');
const log = (...a) => console.error('[cpuprof]', ...a);

/** Start the sampling profiler on one CDP session; returns a stop() that yields
 * the raw profile. A session that refuses (e.g. a worker without the Profiler
 * domain) yields null instead of failing the run. */
const startProfiler = async (session) => {
  try {
    await session.send('Profiler.enable');
    await session.send('Profiler.setSamplingInterval', { interval: INTERVAL_US });
    await session.send('Profiler.start');
    return async () => {
      try {
        const { profile } = await session.send('Profiler.stop');
        return profile;
      } catch {
        return null;
      }
    };
  } catch {
    return async () => null;
  }
};

/** Self time per function from Chrome's CPU profile: samples[i] is the node id
 * on top during timeDeltas[i]. Sorted, top 30. */
const selfTime = (profile) => {
  if (!profile) return [];
  const byNode = new Map(profile.nodes.map((n) => [n.id, n]));
  const agg = new Map();
  let total = 0;
  profile.samples.forEach((id, i) => {
    const dt = Math.max(0, profile.timeDeltas[i] ?? 0);
    total += dt;
    const cf = byNode.get(id)?.callFrame;
    if (!cf) return;
    const key = `${cf.functionName || '(anon)'} @ ${cf.url.split('/').pop() || '?'}:${cf.lineNumber}`;
    agg.set(key, (agg.get(key) ?? 0) + dt);
  });
  return [...agg.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30)
    .map(([fn, us]) => ({ fn, ms: +(us / 1000).toFixed(1), pct: total ? +((us / total) * 100).toFixed(1) : 0 }));
};

/** Install the 4 Hz per-frame recorder before the measured window opens. */
const installRecorder = (page) =>
  page.evaluate(`
    const rec = [];
    let lastFrame = -1;
    let lastT = -1e9;
    const loop = () => {
      const t = performance.now();
      if (t - lastT > 250) {
        lastT = t;
        const i = window.__STRAND.info();
        if (i.frame !== lastFrame) {
          lastFrame = i.frame;
          rec.push({ t, frame: i.frame, calls: i.calls, triangles: i.triangles, cpuFrameMs: i.cpuFrameMs, cpuRenderMs: i.cpuRenderMs });
        }
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    window.__cpuRec = rec;
  `);

/** Collect one stop() per page worker; a worker without a CDP client is skipped. */
const startWorkerProfilers = async (page) => {
  const workers = page.workers();
  const stops = [];
  for (const w of workers) {
    const session = w._client ?? w.client;
    if (!session) continue;
    stops.push({ url: w.url(), stop: await startProfiler(session) });
  }
  return { workers, stops };
};

const server = await startStaticServer({ root: DIST });
const browser = await launchChrome({
  gpu: GPU,
  uncapped: true,
  extra: ['--enable-unsafe-swiftshader']
});

let out;
try {
  const { page, url } = await openStrandPage(browser, {
    url: server.url,
    query: `bench=1&seed=${SEED}&quality=${QUALITY}` + (GPU === 'webgpu' ? '&gpu=webgpu' : '') + (EXTRA ? `&${EXTRA}` : ''),
    viewport: { width: WIDTH, height: HEIGHT },
    consoleLevels: [],
    waitUntil: 'domcontentloaded'
  });
  log('goto', url);
  await waitForFrameAbove(page, 150);

  await installRecorder(page);

  const mainCdp = await page.createCDPSession();
  const stopMain = await startProfiler(mainCdp);
  const { workers, stops } = await startWorkerProfilers(page);
  log(`profilers: main + ${stops.length} workers (${workers.map((w) => path.basename(w.url())).join(',')})`);

  const flight = await page.evaluate(`window.__STRAND.runBench(${SECONDS})`);

  const mainProfile = await stopMain();
  const workerProfiles = [];
  for (const w of stops) workerProfiles.push({ url: w.url, profile: await w.stop() });
  const frames = await page.evaluate('window.__cpuRec');

  const framesIn = frames.filter((f) => f.t >= frames[0].t && f.t <= frames[0].t + SECONDS * 1000);
  const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  out = {
    meta: {
      seconds: SECONDS,
      seed: SEED,
      quality: QUALITY,
      gpu: GPU,
      intervalUs: INTERVAL_US,
      workers: workers.map((w) => path.basename(w.url()))
    },
    flight: { fps: flight.fps, p50: flight.p50, p95: flight.p95, p99: flight.p99 },
    frames: {
      n: framesIn.length,
      callsMed: med(framesIn.map((f) => f.calls)),
      trisMed: med(framesIn.map((f) => f.triangles)),
      cpuFrameMsMed: med(framesIn.map((f) => f.cpuFrameMs)),
      cpuRenderMsMed: med(framesIn.map((f) => f.cpuRenderMs)),
      worst: framesIn.slice().sort((a, b) => b.cpuFrameMs - a.cpuFrameMs).slice(0, 8)
    },
    mainTop: selfTime(mainProfile),
    workersTop: workerProfiles.map((w) => ({
      url: path.basename(w.url),
      top: selfTime(w.profile).slice(0, 12)
    }))
  };
  fs.writeFileSync(
    path.join(SCRIPT_DIR, OUT),
    JSON.stringify({ summary: out, mainProfile, workerProfiles })
  );
} finally {
  await closeChrome(browser);
  await server.close();
}
process.stdout.write(`${JSON.stringify(out)}\n`);
