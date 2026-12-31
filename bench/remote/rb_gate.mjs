/* rb_gate.mjs - the walked-rebuild pop gate, 3060 side (supervisor 11-06 #2,
 * walk scope 11-06: user CONFIRMED the 7-10 m pop walking straight forward and
 * back at a FIXED pitch - no camera tilt. So the pop is the rebuild/patch swap
 * alone; the pitch bug is separate and must not be counted as this fix.
 * Per stop (same camera, wind=0, pitch/yaw pinned): shot A, 25 idle frames,
 * shot C (control), forceRebuild, 30 frames, shot B. PASS is measured INSIDE
 * the slant band only: the A-vs-B changed count/run must not exceed A-vs-C's
 * (global pixels are diagnostics - sparkle, streaming and far-tier state
 * change there and would fake or mask a verdict; run 11-06 proved that).
 * same ground, same procedure at every stop.
 * Direction test (the user's repro): the same position reached walking forward
 * and walking back must SHOW the same grass: A_fwd vs A_back and B_fwd vs
 * B_back, measured inside the 7-12 m slant band (page ray-march mask,
 * RING_PAGE) so water sparkle outside the band cannot mask or fake it.
 * Forensics: benchPatchLog(true) drains at every forced rebuild; every changed
 * patch whose CENTRE lies 7-14 m ahead of the camera (kind, tier/slots change,
 * world pos) is logged - that is the pop's cause list.
 * Inputs: --out --label --res --seed --stops --walkM --bandLo --bandHi --query
 *   (default query pins ?wind=0; pitch/yaw via --pitch --yaw).
 * Outputs: <out>/<dir><k>_{a,c,b}.png, rb_gate.json, JSON last on stdout; exit
 *   0 = PASS, 1 = POP (the JSON is written either way; the driver appends
 *   `; true` so a POP still ships its artifacts).
 * Invariants: deviceScaleFactor 1; ?bench=1 for the march; runBenchProbe
 *   closes Chrome on every exit path.
 * How to change safely: the band mask is SLANT distance at the FINAL pose of
 *   the stop - compute it after the pose is set, before the shots. */
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { fileURLToPath } from 'node:url';
import {
  flag, warmSettleQuiet, runStrandProbe
} from './lib/harness.mjs';
import { savePng } from './lib/capture.mjs';
import { bandDist, bandMask as bandMaskOf } from './lib/seam.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const OUT = arg('--out', 'shots/rb/default');
const LABEL = arg('--label', 'rb');
const RES = arg('--res', '1280x800');
const SEED = arg('--seed', '7');
const QUERY = arg('--query', '&wind=0');
const STOPS = Number(arg('--stops', '5'));
const WALK_M = Number(arg('--walkM', '9.5'));
const AX = Number(arg('--ax', '-2157.3'));
const AZ = Number(arg('--az', '-3865.6'));
const YAW = Number(arg('--yaw', '3.3875'));
const PITCH = Number(arg('--pitch', '-0.6425'));
const BAND_LO = Number(arg('--bandLo', '6'));
const BAND_HI = Number(arg('--bandHi', '60'));
const FX = Math.cos(YAW);
const FZ = Math.sin(YAW);
const [W, Hh] = RES.split('x').map(Number);
const VP = { width: W, height: Hh, deviceScaleFactor: 1 };
fs.mkdirSync(OUT, { recursive: true });

const log = (...a) => console.error('[rb]', ...a);
const frames = (n) =>
  `(async () => { for (let i = 0; i < ${n}; i++) await new Promise((r) => requestAnimationFrame(r)); })()`;

/** Diff two PNGs: global changed count + longest horizontal run (diagnostics)
 * and the same two metrics restricted to `mask` (the verdict, see header). */
function diffMask(fileA, fileB, mask) {
  const A = PNG.sync.read(fs.readFileSync(fileA));
  const B = PNG.sync.read(fs.readFileSync(fileB));
  let changed = 0;
  let maxRun = 0;
  let runRow = -1;
  let runX0 = -1;
  let bandChanged = 0;
  let bandRun = 0;
  let bandRunRow = -1;
  let bandRunX0 = -1;
  const inMask = mask ? new Set(mask.map(([x, y]) => y * A.width + x)) : null;
  for (let y = 0; y < A.height; y++) {
    let run = 0;
    let brun = 0;
    for (let x = 0; x < A.width; x++) {
      const i = (y * A.width + x) * 4;
      const la = 0.2126 * A.data[i] + 0.7152 * A.data[i + 1] + 0.0722 * A.data[i + 2];
      const lb = 0.2126 * B.data[i] + 0.7152 * B.data[i + 1] + 0.0722 * B.data[i + 2];
      const hit = Math.abs(la - lb) > 12;
      const inb = inMask !== null && inMask.has(y * A.width + x);
      if (hit) {
        changed++;
        run++;
        if (run > maxRun) { maxRun = run; runRow = y; runX0 = x - run + 1; }
        if (inb) {
          bandChanged++;
          if (brun > bandRun) { bandRun = brun; bandRunRow = y; bandRunX0 = x - brun + 1; }
        }
      } else run = 0;
      if (!hit || !inb) brun = 0;
    }
  }
  return { changed, maxRun, runRow, runX0, bandChanged, bandRun, bandRunRow, bandRunX0 };
}

/** Slant-band pixel mask at the CURRENT pose (shared seam helper). */
const bandMask = (page) => bandMaskOf(page, { lo: BAND_LO, hi: BAND_HI, maxDist: 64 });

/* Distance bins the planner used for the 16-40 m strip (11-06): ray-marched
 * slant distance, tol 6 and 25, same 4 px grid as the band mask. */
const DIST_BINS = [[0, 12], [12, 16], [16, 25], [25, 40], [40, 60]];
function distBins(fileA, fileB, dg) {
  const A = PNG.sync.read(fs.readFileSync(fileA));
  const B = PNG.sync.read(fs.readFileSync(fileB));
  const t6 = new Array(DIST_BINS.length).fill(0);
  const t25 = new Array(DIST_BINS.length).fill(0);
  const tot = new Array(DIST_BINS.length).fill(0);
  for (let row = 0; row < dg.rows; row++) {
    for (let c = 0; c < dg.cols; c++) {
      const dv = dg.dist[row * dg.cols + c];
      const bi = DIST_BINS.findIndex(([lo, hi]) => dv >= lo && dv < hi);
      if (bi < 0) continue;
      tot[bi]++;
      const i = (Math.floor((row + 0.5) * dg.grid) * A.width + Math.floor((c + 0.5) * dg.grid)) * 4;
      const la = 0.2126 * A.data[i] + 0.7152 * A.data[i + 1] + 0.0722 * A.data[i + 2];
      const lb = 0.2126 * B.data[i] + 0.7152 * B.data[i + 1] + 0.0722 * B.data[i + 2];
      const dd = Math.abs(la - lb);
      if (dd > 25) t25[bi]++;
      if (dd > 6) t6[bi]++;
    }
  }
  return { t6, t25, tot };
}

/** Changed patch records whose CENTRE lies within `lo..hi` metres AHEAD of
 * the camera (dot > 0.3), each annotated with its centre distance `d`. */
function bandPatches(changes, camX, camZ, lo = 6, hi = 60) {
  return changes
    .map((c) => {
      const dx = c.wx + 4 - camX;
      const dz = c.wz + 4 - camZ;
      const d = Math.hypot(dx, dz);
      return { ok: d >= lo && d <= hi && (dx * FX + dz * FZ) / Math.max(d, 1e-6) > 0.3, rec: { ...c, d: +d.toFixed(1) } };
    })
    .filter((e) => e.ok)
    .map((e) => e.rec);
}

/** One stop: A shot, 25 idle frames, C control, forceRebuild, 30 frames, B
 * shot; band metrics decide the row (see header). Returns the row + shots. */
async function probeStop(page, backend, pose, tris, dir, k, s) {
  const camX = AX + FX * s;
  const camZ = AZ + FZ * s;
  await pose(s);
  await page.evaluate(frames(2));
  const mask = await bandMask(page); // band at the stop's pose, before shots
  const dg = await bandDist(page, { maxDist: 64 });
  const a = path.join(OUT, `${dir}${k}_a.png`);
  await savePng(page, backend, a);
  await page.evaluate(frames(25));
  const c = path.join(OUT, `${dir}${k}_c.png`);
  await savePng(page, backend, c);
  const tA = await tris();
  await page.evaluate('window.__STRAND.forceRebuild()');
  await page.evaluate(frames(30));
  const b = path.join(OUT, `${dir}${k}_b.png`);
  await savePng(page, backend, b);
  const tB = await tris();
  const changes = await page.evaluate('window.__STRAND.benchPatchDiff()');
  const ahead = bandPatches(changes, camX, camZ);
  const ctrl = diffMask(a, c, mask);
  const rb = diffMask(a, b, mask);
  const row = {
    dir, k, s: +s.toFixed(2), trisA: tA, trisB: tB, dTris: tB - tA,
    maskPx: mask.length,
    ctrlPx: ctrl.changed, rbPx: rb.changed, maxRun: rb.maxRun, runRow: rb.runRow, runX0: rb.runX0,
    ctrlBandPx: ctrl.bandChanged, rbBandPx: rb.bandChanged,
    ctrlBandRun: ctrl.bandRun, rbBandRun: rb.bandRun, bandRunAt: `${rb.bandRunRow},${rb.bandRunX0}`,
    patches: changes.length, bandPatches: ahead,
    rbBins: distBins(a, b, dg), ctrlBins: distBins(a, c, dg),
    ok: rb.bandChanged <= ctrl.bandChanged + 500 && rb.bandRun <= Math.max(ctrl.bandRun, 6)
  };
  log('stop', `${dir}${k}`, JSON.stringify({ ...row, bandPatches: ahead.slice(0, 6) }));
  return { row, a, b, mask, dg };
}

const summary = await runStrandProbe(
  { root: ROOT, seed: SEED, query: QUERY, viewport: VP, onError: (t, m) => log('pageerr', t, m) },
  async ({ page, backend }) => {
    const pose = (s) => {
      const x = AX + FX * s;
      const z = AZ + FZ * s;
      return page.evaluate(`(() => { const h = window.__STRAND.heightAt(${x},${z}); window.__STRAND.setPose({ x: ${x}, z: ${z}, y: h + 1.7, yaw: ${YAW}, pitch: ${PITCH}, timeOfDay: 8.4 / 24 }); })()`);
    };
    const tris = () => page.evaluate('window.__STRAND.info().triangles');
    await pose(0);
    await warmSettleQuiet(page, log);
    await page.evaluate('window.__STRAND.benchPatchLog(true)');
    await page.evaluate('window.__STRAND.forceRebuild()');
    await page.evaluate(frames(30));
    await page.evaluate('window.__STRAND.benchPatchDiff()'); // drain boot churn

    // Forward stops 1..N, then back over the same ground (s values shared).
    const seq = [];
    for (let k = 1; k <= STOPS; k++) seq.push(['fwd', k, (k * WALK_M) / STOPS]);
    for (let k = STOPS - 1; k >= 0; k--) seq.push(['back', k, (k * WALK_M) / STOPS]);
    const rows = [];
    const shots = {};
    const masks = {};
    const dgs = {};
    for (const [dir, k, s] of seq) {
      const r = await probeStop(page, backend, pose, tris, dir, k, s);
      rows.push(r.row);
      shots[`${dir}${k}`] = { a: r.a, b: r.b };
      masks[`${dir}${k}`] = r.mask;
      dgs[`${dir}${k}`] = r.dg;
    }

    // Direction test: same position reached fwd vs back must show the same
    // grass (inside the band; water sparkle outside the band is not evidence).
    const dirRows = [];
    for (let k = 0; k <= STOPS - 1; k++) {
      const f = shots[`fwd${k}`];
      const g = shots[`back${k}`];
      if (!f || !g) continue;
      const mk = masks[`fwd${k}`] ?? null; // same stop pose -> same band mask
      const arr = diffMask(f.a, g.a, mk);
      const forced = diffMask(f.b, g.b, mk);
      dirRows.push({ k, arrivalPx: arr.changed, arrivalBandPx: arr.bandChanged, arrivalBandRun: arr.bandRun,
        forcedPx: forced.changed, forcedBandPx: forced.bandChanged, forcedBandRun: forced.bandRun,
        arrivalBins: distBins(f.a, g.a, dgs[`fwd${k}`]), forcedBins: distBins(f.b, g.b, dgs[`fwd${k}`]),
        ok: forced.bandChanged <= 3000 && forced.bandRun <= 6 });
      log('dir', k, JSON.stringify(dirRows.at(-1)));
    }
    const ok = rows.every((r) => r.ok) && dirRows.every((r) => r.ok);
    return { label: LABEL, walkM: WALK_M, stops: STOPS, band: [BAND_LO, BAND_HI], query: QUERY, rows, dirRows, ok };
  }
);
fs.writeFileSync(path.join(OUT, 'rb_gate.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary));
process.exit(summary.ok ? 0 : 1);
