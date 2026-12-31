/* p2g_flicker.mjs - the P2g per-frame flash table (docs/arch/P2G_BRIEF.md + UPDATE
 * 23:05). Runs ON THE 3060 (Chrome via the shared harness; the driver holds the
 * GPU flock). The user: far trees "flash altogether with same faraway tree in
 * near area" while flying - ONE shared per-frame event. This tool prints, for
 * EVERY rendered frame of each arm:
 *   frame#, simSteps, cam, event bits (tree rebuild / tree grow / sea refract /
 *   sea reflect / shadow cascades), changed px in the FAR crop, changed px in the
 *   NEAR crop. A flash = BOTH crops jump in the same frame; the columns say which
 *   event the flash frames follow.
 * Arms (one switch each, per the UPDATE):
 *   live boot (tree3d=1): hover, creep(0.25 m), step(2.5 m), creepFrozen (wind 0 +
 *     uTime pinned), creepFreeze (cellStream dirty pass frozen), creepNoRefl (sea
 *     mirror pass off)
 *   a boot (tree3d=0):    creep                      <- the A level to beat
 *   real boot (real=1):   creep, creepNoShadow       <- cascades exist in real only
 * Camera is set from code (setPose + stepTo), no real input. CREEP prints its
 * rebuild count and MUST show 0 (2 m total < rebuildDistM 2 m is a strict >).
 * Raw output (rows JSON, strip PNG, plate PNG) stays HERE on the box; the driver
 * pulls only the small artifacts (RP1 RULE). stdout LAST line = summary JSON.
 * Usage: node p2g_flicker.mjs --out shots/p2g/L --boot live|a|real
 *        --far x,y,w,h --near x,y,w,h [--label L] [--cam x,z,y,yaw,pitch,tHours]
 *        [--plateOnly]  (--plateOnly: settle, save plate.png, exit)
 * Output: <out>/rows_<arm>.json, <out>/strip_creep.png (live creep only),
 *         <out>/plate.png (--plateOnly), <out>/summary.json. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flag, warmSettleQuiet, runStrandProbe } from './lib/harness.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const LABEL = arg('--label', 'p2g');
const OUT = arg('--out', `shots/p2g/${LABEL}`);
const BOOT = arg('--boot', 'live');
const RES = arg('--res', '1280x800');
const SEED = arg('--seed', '7');
const PLATE_ONLY = argv.includes('--plateOnly');
/* The brief's fly cam (SIX parts; five parts silently falls back - RP1 trap). */
const CAM = arg('--cam', '-2112.5,-4085.9,171.4,3.07,-0.1075,8.40');
const FAR = arg('--far', '430,220,420,300').split(',').map(Number); // printed; pick from plate.png
const NEAR = arg('--near', '300,520,300,220').split(',').map(Number);
const [VW, VH] = RES.split('x').map(Number);
const VP = { width: VW, height: VH, deviceScaleFactor: 1 };
const log = (...a) => console.error(`[p2g:${BOOT}]`, ...a);
fs.mkdirSync(OUT, { recursive: true });

const [cx, cz, cy, yaw, pitch, tHours] = CAM.split(',').map(Number);
const BASE = { x: cx, z: cz, y: cy, yaw, pitch, timeOfDay: tHours / 24 };
/* Fly-forward = the camera's -Z axis under rotation (pitch, yaw, 0), order YXZ
 * (App.applyPose): (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)). */
const FWD = [
  -Math.sin(yaw) * Math.cos(pitch),
  Math.sin(pitch),
  -Math.cos(yaw) * Math.cos(pitch)
];
const CROPS = [
  { name: 'far', x: FAR[0], y: FAR[1], w: FAR[2], h: FAR[3] },
  { name: 'near', x: NEAR[0], y: NEAR[1], w: NEAR[2], h: NEAR[3] }
];

/** Event bit table (mirrors src/debug/frameRec.ts EV). */
const EV = { R: 1, G: 2, RF: 4, RR: 8, C0: 16, C1: 32, C2: 64, Ro: 128, Go: 256 };
const evStr = (ev) =>
  Object.entries(EV)
    .filter(([, b]) => (ev & b) !== 0)
    .map(([k]) => k)
    .join('+') || '-';

const ARMS = {
  live: [
    ['hover', { step: 0 }],
    ['creep', { step: 0.25, keepRaw: true }],
    ['step', { step: 2.5 }],
    ['stepFreeze', { step: 2.5, switches: { freezeRebuild: true } }],
    ['stepFrozen', { step: 2.5, wind0: true, timeFrozen: true }],
    ['stepNoTrees', { step: 2.5, switches: { notrees: true } }],
    ['creepFrozen', { step: 0.25, wind0: true, timeFrozen: true }],
    ['creepFreeze', { step: 0.25, switches: { freezeRebuild: true } }],
    ['creepNoRefl', { step: 0.25, switches: { noreflect: true } }],
    ['creepNoTrees', { step: 0.25, switches: { notrees: true } }],
    ['fly', { step: 1.0 }],
    ['flyFreeze', { step: 1.0, switches: { freezeRebuild: true } }],
    ['fastfly', { step: 2.0 }],
    ['fastflyFreeze', { step: 2.0, switches: { freezeRebuild: true } }]
  ],
  a: [['creep', { step: 0.25 }]],
  real: [
    ['creep', { step: 0.25 }],
    ['creepNoShadow', { step: 0.25, switches: { noshadow: true } }]
  ]
}[BOOT];

const ONLY = arg('--arms', '');
const ARM_LIST = ONLY ? ARMS.filter(([n]) => ONLY.split(',').includes(n)) : ARMS;

const query =
  (BOOT === 'a' ? '&tree3d=0' : '&tree3d=1') +
  (BOOT === 'real' ? '&real=1' : '') +
  `&cam=${CAM}`;

/** One arm, entirely in-page (one round trip): set the suspect switches, arm
 * the recorder, then per frame set the camera pose, run ONE fixed step, and
 * wait for the rAF that renders it. Returns the recorder rows (+ strip). */
async function runArm(spec) {
  const S = window.__STRAND;
  for (const [k, v] of Object.entries(spec.switches)) S.frameRecSwitch(k, v);
  const pose = (d) => ({
    x: spec.base.x + spec.fwd[0] * d,
    z: spec.base.z + spec.fwd[2] * d,
    y: spec.base.y + spec.fwd[1] * d,
    yaw: spec.base.yaw,
    pitch: spec.base.pitch,
    timeOfDay: spec.base.timeOfDay,
    ...(spec.wind0 ? { windMps: 0 } : {})
  });
  if (spec.step > 0) S.setPose(pose(0));
  // Let the pose-0 rebuild (if any) settle BEFORE the recorder arms, so frame 1
  // of CREEP is a quiet frame, not the settle frame.
  await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
  S.frameRecStart({ crops: spec.crops, maxFrames: spec.frames * 2 + 10, keepRaw: spec.keepRaw });
  for (let i = 0; i < spec.frames; i++) {
    if (spec.step > 0) S.setPose(pose((i + 1) * spec.step));
    S.stepTo(S.info().simSteps + 1);
    if (spec.timeFrozen) {
      S.freezeNow();
      S.setTime(spec.tPin);
    }
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
  }
  const out = await S.frameRecGet();
  S.frameRecStop();
  for (const k of Object.keys(spec.switches)) S.frameRecSwitch(k, false);
  return out;
}

/** The between-arm settle: no holes, no in-flight, the tree stream quiet. */
const QUIET = `(() => { const i = window.__STRAND.info(); const t = i.tree;
  return i.holes === 0 && i.pending === 0 && i.inFlight === 0 &&
    t.streaming === false && (t.pending === undefined || t.pending === 0); })()`;

const med = (a) => (a.length ? a.sort((x, y) => x - y)[Math.floor(a.length / 2)] : -1);

/** One arm: return to the base cam, settle, run the in-page frame loop, save
 * the rows (+ strip), print the per-frame table, return the arm summary row. */
async function runOneArm(page, log, name, spec) {
  await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(BASE)})`);
  await page.waitForFunction(QUIET, { timeout: 90000, polling: 250 }).catch(() => log('quiet timeout', name));
  const out = await page.evaluate(runArm, {
    base: BASE,
    fwd: FWD,
    crops: CROPS.map(({ x, y, w, h }) => ({ x, y, w, h })),
    frames: 8,
    step: spec.step,
    wind0: spec.wind0 === true,
    timeFrozen: spec.timeFrozen === true,
    tPin: 12.5,
    switches: spec.switches ?? {},
    keepRaw: spec.keepRaw === true
  });
  const rows = out.rows;
  fs.writeFileSync(path.join(OUT, `rows_${name}.json`), JSON.stringify(rows));
  if (out.stripPng) {
    fs.writeFileSync(path.join(OUT, `strip_${name}.png`), Buffer.from(out.stripPng.split(',')[1], 'base64'));
  }
  const rebuilds = rows.filter((r) => (r.ev & EV.R) !== 0).length;
  const grows = rows.filter((r) => (r.ev & EV.G) !== 0).length;
  const farCh = rows.map((r) => r.crops[0].ch).filter((c) => c >= 0);
  const nearCh = rows.map((r) => r.crops[1].ch).filter((c) => c >= 0);
  const pair = rows.filter((r) => r.crops[0].ch >= 0);
  const flash = pair.filter(
    (r) =>
      r.crops[0].ch > CROPS[0].w * CROPS[0].h * 0.02 &&
      r.crops[1].ch > CROPS[1].w * CROPS[1].h * 0.02
  ).length;
  const arm = {
    arm: name,
    frames: rows.length,
    rebuilds,
    grows,
    farMed: med(farCh),
    farMax: farCh.length ? Math.max(...farCh) : -1,
    nearMed: med(nearCh),
    nearMax: nearCh.length ? Math.max(...nearCh) : -1,
    flashFrames: flash
  };
  log('arm', name, JSON.stringify(arm));
  console.log(`--- ${name} (${rows.length} rendered frames; rebuilds=${rebuilds} grows=${grows}) ---`);
  console.log('f     s   cam(z)        ev         far.px  near.px');
  for (const r of rows) {
    console.log(
      `${String(r.f).padEnd(5)} ${String(r.s).padEnd(3)} ${String(r.cam[2]).padEnd(11)} ` +
        `${evStr(r.ev).padEnd(10)} ${String(r.crops[0].ch).padStart(6)} ${String(r.crops[1].ch).padStart(7)}`
    );
  }
  return arm;
}

const summary = await runStrandProbe(
  { root: ROOT, seed: SEED, query, viewport: VP, onError: (t, m) => log('pageerr', t, m) },
  async ({ page, backend }) => {
    await warmSettleQuiet(page, log);
    const info0 = await page.evaluate('window.__STRAND.info()');
    log('settled at', CAM, '| tree', JSON.stringify(info0.tree));

    if (PLATE_ONLY) {
      const url = await page.evaluate('window.__STRAND.captureFrame()');
      fs.writeFileSync(path.join(OUT, 'plate.png'), Buffer.from(url.split(',')[1], 'base64'));
      const s = { boot: BOOT, cam: CAM, far: FAR, near: NEAR, plate: 'ok', backend };
      fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(s, null, 2));
      return s;
    }

    const arms = [];
    for (const [name, spec] of ARM_LIST) arms.push(await runOneArm(page, log, name, spec));
    const s = {
      label: LABEL,
      boot: BOOT,
      backend,
      cam: CAM,
      farCrop: FAR,
      nearCrop: NEAR,
      arms,
      verdict:
        BOOT === 'live'
          ? `creep rebuilds must be 0: ${arms.find((a) => a.arm === 'creep')?.rebuilds}`
          : ''
    };
    fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(s, null, 2));
    return s;
  }
);
console.log(JSON.stringify(summary));
