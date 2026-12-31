/* pitch_probe.mjs - the 11-06 grass near-band pop proof (3060 side).
 * Root cause (supervisor 11-06): grassSystem.checkDirty compared the FLATTENED
 * (yaw-only) forward while GrassBucketer culls with the full 3D frustum. Rebuild
 * while pitched down, then look up without moving: visible patches stayed
 * culled until the next rebuild - a dark band / pop.
 * Three proofs in one run (supervisor's list):
 *  P1 REPRO  at CAM: pitch DOWN 90 frames, pitch UP 240 frames; record tris +
 *      the 7-10 m band luma, then forceRebuild and record again.
 *      PASS: |tris delta| <= 1 % and the band luma does not move (it was
 *      already right before forcing).
 *  P2 SWEEP  pitch DOWN -> UP in --step radians at CAM. Pass A forces a
 *      rebuild at every step (ground-truth tris per pitch); pass B never forces
 *      (what the user sees). PASS: no B step draws < 99 % of A's tris at the
 *      same pitch = no frame with missing patches.
 *  P3 WALK   seat at A (pitched up), look DOWN first (forces the pitched-down
 *      rebuild the user walked with), look up, walk A -> B in --walkSteps.
 *      Per step: tris, grass.ms (rebuild spike), masked 7-10 m band luma (page
 *      ray-march mask at the final pose, RING_PAGE). PASS: the worst step-to-
 *      step band jump <= max(3 x median, median + 0.5) AND the final frame
 *      matches its own forced rebuild within 0.5 luma.
 * Inputs: --out --label --res --seed --cam 'x,z,y,yaw,pitch,tHours' --down
 *   --up --step --walkA 'x,z,y' --walkB 'x,z,y' --walkPitch --walkSteps --query.
 * Outputs: <out>/p1_before.png p1_after.png p3_<i>.png p3_forced.png pitch_probe.json;
 *   the JSON as the LAST stdout line. runStrandProbe always closes Chrome.
 * Invariants: ?bench=1 (window.__APP for the march); deviceScaleFactor 1 so
 *   march px == PNG px; wind pinned (?wind=0) so band luma is field content.
 * How to change safely: the band mask is SLANT distance from the camera; the
 *   march must run at the FINAL pose - an earlier pose shifts the mask. */
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { fileURLToPath } from 'node:url';
import {
  flag, warmSettleQuiet, runStrandProbe
} from './lib/harness.mjs';
import { savePng } from './lib/capture.mjs';
import { bandMask as bandMaskOf } from './lib/seam.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const OUT = arg('--out', 'shots/pitch/default');
const LABEL = arg('--label', 'pitch');
const RES = arg('--res', '1280x800');
const SEED = arg('--seed', '7');
const QUERY = arg('--query', '&wind=0');
const CAM = arg('--cam', '-2157.3,-3865.6,112.2,3.3875,-0.1,8.40');
const DOWN = Number(arg('--down', '-1.5'));
const UP = Number(arg('--up', '-0.1'));
const SWEEP = Number(arg('--step', '0.05'));
const WALK_A = arg('--walkA', '-2157.3,-3865.6,112.2');
const WALK_B = arg('--walkB', '-2157.2,-3865.0,112.0');
const WALK_PITCH = Number(arg('--walkPitch', '-0.6425'));
const WALK_STEPS = Number(arg('--walkSteps', '6'));
const BAND_LO = Number(arg('--bandLo', '7'));
const BAND_HI = Number(arg('--bandHi', '10'));
const [W, Hh] = RES.split('x').map(Number);
const VP = { width: W, height: Hh, deviceScaleFactor: 1 };
fs.mkdirSync(OUT, { recursive: true });

const log = (...a) => console.error('[pitch]', ...a);
const poseOf = (cam, pitch) => {
  const [x, z, y, yaw, , tHours] = cam.split(',').map(Number);
  return { x, z, y, yaw, pitch, timeOfDay: tHours / 24 };
};
const frames = (n) =>
  `(async () => { for (let i = 0; i < ${n}; i++) await new Promise((r) => requestAnimationFrame(r)); })()`;
const setPose = (page, p) => page.evaluate(`window.__STRAND.setPose(${JSON.stringify(p)})`);
const tris = (page) => page.evaluate('window.__STRAND.info().triangles');
const grassMs = (page) => page.evaluate('window.__STRAND.info().grass.ms');
const force = async (page) => {
  await page.evaluate('window.__STRAND.forceRebuild()');
  await page.evaluate(frames(4));
};

/** Slant-distance band mask at the CURRENT pose (shared seam helper). */
const bandMask = (page) => bandMaskOf(page, { lo: BAND_LO, hi: BAND_HI });

/** Mean Rec-709 luma of the masked pixels of a PNG. */
function maskedLuma(file, mask) {
  const png = PNG.sync.read(fs.readFileSync(file));
  let s = 0;
  for (const [x, y] of mask) {
    const i = (y * png.width + x) * 4;
    s += 0.2126 * png.data[i] + 0.7152 * png.data[i + 1] + 0.0722 * png.data[i + 2];
  }
  return +(s / mask.length).toFixed(4);
}

/** P1: the supervisor's pitch-down-then-up repro at CAM. */
async function p1(page, backend) {
  await setPose(page, poseOf(CAM, DOWN));
  await page.evaluate(frames(90));
  await setPose(page, poseOf(CAM, UP));
  await page.evaluate(frames(240));
  const trisA = await tris(page);
  const before = path.join(OUT, 'p1_before.png');
  await savePng(page, backend, before);
  await force(page);
  const trisB = await tris(page);
  const after = path.join(OUT, 'p1_after.png');
  await savePng(page, backend, after);
  const mask = await bandMask(page);
  const bandA = maskedLuma(before, mask);
  const bandB = maskedLuma(after, mask);
  const out = {
    maskPx: mask.length,
    trisA, trisB,
    trisDeltaPct: +(((trisA - trisB) / trisB) * 100).toFixed(3),
    bandA, bandB, bandDelta: +(bandB - bandA).toFixed(4),
    ok: Math.abs((trisA - trisB) / trisB) <= 0.01 && Math.abs(bandB - bandA) <= 0.5
  };
  log('p1', JSON.stringify(out));
  return out;
}

/** P2: pitch sweep; forced truth curve, then the unforced user curve. */
async function p2(page) {
  const pitches = [];
  for (let p = DOWN; p <= UP + 1e-9; p += SWEEP) pitches.push(+p.toFixed(4));
  const truth = [];
  for (const p of pitches) {
    await setPose(page, poseOf(CAM, p));
    await page.evaluate(frames(10));
    await force(page);
    truth.push(await tris(page));
  }
  await setPose(page, poseOf(CAM, DOWN));
  await page.evaluate(frames(90)); // fresh pitched-down rebuild, then no forcing
  const seen = [];
  for (const p of pitches) {
    await setPose(page, poseOf(CAM, p));
    await page.evaluate(frames(10));
    seen.push(await tris(page));
  }
  const ratios = seen.map((s, i) => +(s / truth[i]).toFixed(4));
  const minRatio = Math.min(...ratios);
  const out = { steps: pitches.length, minRatio, minAt: pitches[ratios.indexOf(minRatio)], ok: minRatio >= 0.99 };
  log('p2', JSON.stringify({ pitches, truth, seen, ratios }));
  log('p2v', JSON.stringify(out));
  return out;
}

/** P3: seat up, look down (the rebuild the user walked with), look up, walk A->B. */
async function p3(page, backend) {
  const [ax, az, ay] = WALK_A.split(',').map(Number);
  const [bx, bz, by] = WALK_B.split(',').map(Number);
  const camA = `${ax},${az},${ay},3.3875,${WALK_PITCH},8.40`;
  await setPose(page, poseOf(camA, WALK_PITCH));
  await page.evaluate(frames(60));
  await setPose(page, poseOf(camA, DOWN));
  await page.evaluate(frames(90));
  await setPose(page, poseOf(camA, WALK_PITCH));
  await page.evaluate(frames(60));
  const steps = [];
  for (let i = 0; i <= WALK_STEPS; i++) {
    const f = i / WALK_STEPS;
    const p = { ...poseOf(camA, WALK_PITCH) };
    p.x = ax + (bx - ax) * f;
    p.z = az + (bz - az) * f;
    p.y = ay + (by - ay) * f;
    await setPose(page, p);
    await page.evaluate(frames(10));
    const file = path.join(OUT, `p3_${String(i).padStart(2, '0')}.png`);
    await savePng(page, backend, file);
    steps.push({ d: +(f * Math.hypot(bx - ax, bz - az)).toFixed(2), tris: await tris(page), ms: +(await grassMs(page)).toFixed(2), file });
  }
  const walkMask = await bandMask(page);
  const forcedFile = path.join(OUT, 'p3_forced.png');
  await force(page);
  await savePng(page, backend, forcedFile);
  const forcedTris = await tris(page);
  const forcedBand = maskedLuma(forcedFile, walkMask);
  for (const s of steps) s.band = maskedLuma(s.file, walkMask);
  const jumps = steps.slice(1).map((s, i) => Math.abs(s.band - steps[i].band));
  const sorted = [...jumps].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const maxJump = Math.max(...jumps, 0);
  const last = steps.at(-1);
  const out = {
    steps: steps.length, maskPx: walkMask.length,
    medJump: +med.toFixed(4), maxJump: +maxJump.toFixed(4),
    maxMs: Math.max(...steps.map((s) => s.ms)),
    lastBand: last.band, forcedBand, bandVsForced: +(forcedBand - last.band).toFixed(4),
    lastTris: last.tris, forcedTris,
    ok: maxJump <= Math.max(3 * med, med + 0.5) && Math.abs(forcedBand - last.band) <= 0.5
  };
  log('p3', JSON.stringify({ steps, out }));
  return out;
}

const summary = await runStrandProbe(
  { root: ROOT, seed: SEED, query: QUERY, viewport: VP, onError: (t, m) => log('pageerr', t, m) },
  async ({ page, backend }) => {
    await setPose(page, poseOf(CAM, UP));
    await warmSettleQuiet(page, log);
    const r1 = await p1(page, backend);
    const r2 = await p2(page);
    const r3 = await p3(page, backend);
    return { label: LABEL, cam: CAM, down: DOWN, up: UP, band: [BAND_LO, BAND_HI], p1: r1, p2: r2, p3: r3, ok: r1.ok && r2.ok && r3.ok };
  }
);
fs.writeFileSync(path.join(OUT, 'pitch_probe.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary));
process.exit(summary.ok ? 0 : 1);
