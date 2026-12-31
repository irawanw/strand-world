/* split_probe.mjs — X10SEA_R3 R1: one WebGPU load of a deployed URL, then the app's own
 * main-thread split (`info().split`: systems vs main draw, renderer.render calls per
 * frame, three's nodes/bindings/geometries/pipeline manager ms+calls) plus an in-page
 * rAF fps sample at a STILL camera.
 * Usage: node split_probe.mjs <query> [settle-ms] [sample-s]
 * Output: one JSON line {query, backend, split, fps, p50, mainMs, fpsArms, errCount}.
 * Invariants: one Chrome, closed in finally; GPU flags from chrome-flags.mjs; never a
 * second launch; no screenshots (this is a timing probe, not a plate).
 * How to change safely: add fields, never a second navigation in one run. */
import { withProbePage } from './probePage.mjs';

const [query = '', settle = '12000', sampleS = '4', size = '1920x1080'] = process.argv.slice(2);
const [vw, vh] = size.split('x').map(Number);
await withProbePage(query, async ({ page, errs }) => {
  await new Promise((r) => setTimeout(r, 4000)); // streams + pipelines settle
  // fps + mainMs (Chrome task seconds / frame), same math as walk_fps.mjs
  const m0 = await page.metrics();
  await page.evaluate(() => {
    window.__dts = [];
    let t = performance.now();
    const f = (n) => { window.__dts.push(n - t); t = n; requestAnimationFrame(f); };
    requestAnimationFrame(f);
  });
  await new Promise((r) => setTimeout(r, Number(sampleS) * 1000));
  const d = await page.evaluate(() => {
    const a = window.__dts.slice(2).sort((x, y) => x - y);
    const s = a.reduce((x, y) => x + y, 0);
    return { n: a.length, fps: +(a.length / s * 1000).toFixed(1), p50: +a[Math.floor(a.length * 0.5)].toFixed(1) };
  });
  const m1 = await page.metrics();
  const mainMs = +(((m1.TaskDuration - m0.TaskDuration) / Math.max(1, d.n)) * 1000).toFixed(2);
  const info = await page.evaluate(() => {
    const i = globalThis.window.__STRAND.info();
    const m = i.seaMesh || {};
    return { split: i.split, backend: i.gpuBackend, cpuFrameMs: i.cpuFrameMs, cpuRenderMs: i.cpuRenderMs,
      seaMesh: { gridTris: m.gridTris, updateMs: m.updateMs, depthMs: m.depthMs, shoreMs: m.shoreMs, seaInRange: m.seaInRange },
      sea: { refrMs: m.refractionMs, reflMs: m.reflectionMs, refrCalls: m.refractionCalls, reflCalls: m.reflectionCalls,
        refrTris: m.refractionTris, reflTris: m.reflectionTris, refrOn: m.refractionDrawn, reflOn: m.reflectionDrawn },
      camX: i.camX, camY: i.camY, camZ: i.camZ, tod: i.pose?.timeOfDay };
  });
  // GPU ms per segment for a 2.5 s window (WebGPU timestamps)
  await page.evaluate(() => globalThis.window.__STRAND.resetGpu());
  await new Promise((r) => setTimeout(r, 2500));
  const gpu = await page.evaluate(() => {
    const i = globalThis.window.__STRAND.info();
    const g = globalThis.window.__STRAND.gpuReport();
    const seg = Object.fromEntries(Object.entries(g.segments || {}).filter(([, v]) => typeof v === 'number' && v > 0.2).map(([k, v]) => [k, +v.toFixed(2)]));
    return { timer: i.gpuTimer, seg, info: i.gpu };
  });
  // one traced frame: every renderer.render call, its target, camera and object count
  // per-system CPU split (?prof=1 only): hq0Cpu render/update + hq0Profile segments
  const prof = await page.evaluate(() => {
    const s = globalThis.window.__STRAND;
    const cpu = s.hq0Cpu ? s.hq0Cpu() : null;
    const p = s.hq0Profile ? s.hq0Profile() : null;
    const mean = (a) => (a && a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
    const segs = {};
    if (p && p.segments) for (const row of p.segments) for (const [k, v] of Object.entries(row)) segs[k] = +((segs[k] || 0) + v / p.segments.length).toFixed(2);
    return { cpu: cpu ? { render: +mean(cpu.render).toFixed(2), raf: +mean(cpu.raf).toFixed(2), update: +mean(cpu.update).toFixed(2) } : null, segs };
  });
  const trace = await page.evaluate(async () => {
    globalThis.window.__STRAND.splitTrace(); // arm
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return globalThis.window.__STRAND.splitTrace(); // drain (and re-arm, harmless)
  });
  const rows = (trace || []).map((r) => `${r.pass}:${r.target}:${r.camera}:${r.objects}`);
  console.log(JSON.stringify({ query: query.slice(-70), ...info, fps: d.fps, p50: d.p50, frames: d.n, mainMs, gpu, prof, rows, errCount: errs.length }));
}, { width: vw || 1920, height: vh || 1080, settleMs: Number(settle) });

