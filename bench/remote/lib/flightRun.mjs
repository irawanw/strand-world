/* flightRun.mjs — the moving-camera phase of the 3060 bench.
 * Purpose: drive `__STRAND.runBench(seconds)` while sampling the live info() once a
 * second, so the row shows whether the world kept up with the camera (the endpoint
 * info() alone equals the last pose's row and cannot tell). Optionally writes route
 * plates at t=5/10/15 s.
 * Inputs: the page, the flight seconds, a `backend` row ({ actual }), the shots dir,
 * and a logger.
 * Outputs: `{ flight, flightTrace, travelled, flightGrass, heapMB }`; `flight` is the
 * app's own result, `travelled` the cumulative camera distance in metres.
 * Invariants: the flight promise is awaited even when a trace poll throws; the loop
 * stops only when the flight ended AND every requested plate was written.
 * How to change safely: the trace expression reads only documented info() fields;
 * a new per-second field belongs here, not in bench.mjs. */
import fs from 'node:fs';
import path from 'node:path';
import { savePng } from './capture.mjs';

const FLIGHT_TRACE = `(() => {
    const i = window.__STRAND.info();
    const k = (s) => s && ({ inst: s.instances, draws: s.draws, cells: s.cells,
      out: s.outstanding, req: s.requested, rq: s.requeued, drop: s.dropped,
      pend: s.pending, holeM: s.holeM === Infinity ? -1 : s.holeM, near: s.nearDone });
    const g = i.grass ?? {};
    return {
      t: +((Date.now() - (window.__STRAND.__flightT0 ?? Date.now())) / 1000).toFixed(2),
      cam: [+i.camX.toFixed(1), +i.camY.toFixed(1), +i.camZ.toFixed(1)],
      tris: i.triangles, calls: i.calls,
      rock: k(i.scatter), bush: k(i.bush), tree: k(i.tree), palm: k(i.palm),
      grass: { inst: g.blades, patches: g.drawn, draws: g.draws, near: g.nearDone, builds: g.buildsPerS, stop: g.stop }
    };
  })()`;

export async function runFlight({ page, seconds, flightShots, backend, shotsDir }) {
  await page.evaluate('window.__STRAND.__flightT0 = Date.now()');
  let flightEnded = false;
  const flightP = page.evaluate(`window.__STRAND.runBench(${seconds})`).then((f) => {
    flightEnded = true;
    return f;
  });
  const flightTrace = [];
  let prevCam = null;
  let travelled = 0;
  const shotTimes = flightShots ? [5, 10, 15] : [];
  const shotsLeft = new Set(shotTimes);
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const s = await page.evaluate(FLIGHT_TRACE).catch(() => null);
    if (s === null) break;
    if (prevCam) travelled += Math.hypot(s.cam[0] - prevCam[0], s.cam[2] - prevCam[2]);
    prevCam = s.cam;
    flightTrace.push({ ...s, distM: +travelled.toFixed(1) });
    for (const st of shotTimes) {
      if (shotsLeft.has(st) && s.t >= st) {
        shotsLeft.delete(st);
        fs.mkdirSync(shotsDir, { recursive: true });
        await savePng(page, backend, path.join(shotsDir, `flight_t${st}.png`));
      }
    }
    if (flightEnded && shotsLeft.size === 0) break;
  }
  const flight = await flightP;
  // The grass churn counters of the last flight second (builds = new patch samples,
  // resamples = the full-cache drop, rebuilds = per-frame set rebuilds).
  const flightGrass = await page.evaluate(`(() => {
    const g = window.__STRAND.info().grass ?? {};
    return { builds: g.buildsPerS, evictions: g.evictionsPerS, resamples: g.resamplesPerS, rebuilds: g.rebuildsPerS, stop: g.stop };
  })()`);
  const heapMB = await page.evaluate(
    'performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null'
  );
  return { flight, flightTrace, travelled, flightGrass, heapMB };
}
