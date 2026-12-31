/* p2g_real.mjs - P2g step 1b strips2 (planner 05:15): REAL-INPUT fly at a pose
 * whose CENTRE-RAY ground hit is ~590 m (tools/p2g_crop_probe.mjs), pitch
 * -0.13 rad (~7.4 deg, near level), 1920x1080. Click to lock, KeyF once, hold
 * KeyW 3 s, then a 1 s mouse-yaw sweep (W stays held - the user flies turning),
 * then release. The bus-hooked frameRec records every rendered frame. Output
 * on the box (RP1 RULE: raw frames stay here): strip_<boot>.jpg = 24
 * consecutive crop frames at 3x, 2 rows of 12, each captioned
 * `f<frame> z<camZ> d<dist>m` - dist marched through __STRAND.heightAt along
 * that frame's centre ray; rows_pass1.json carries the same numbers per frame.
 * No cross-diff (planner: the strips by eye are what count).
 * Run via tools/p2g_real.mjs under the golden lock. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flag, warmSettleQuiet, runStrandProbe } from './lib/harness.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const argv = process.argv;
const arg = (n, d) => flag(argv, n, d);
const BOOT = arg('--boot', 'B');
const SEED = arg('--seed', '7');
const SECS = Number(arg('--secs', '3'));
const SWEEP = Number(arg('--sweep', '1'));
const CAM = arg('--cam', '-2112.5,-4085.9,171.4,3.22,-0.22,8.40');
const CROP = arg('--crop', '').split(',').filter(Boolean).map(Number); // fixed crop, else picker
const SHEET_FROM = Number(arg('--sheetFrom', '12'));
const SHEET_N = Number(arg('--sheetN', '24'));
const OUT = arg('--out', `/var/tmp/strand/p2g_real_${BOOT}`);
const [VW, VH] = arg('--vp', '1920,1080').split(',').map(Number);
const VP = { width: VW, height: VH, deviceScaleFactor: 1 };
fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(`[p2greal:${BOOT}]`, ...a);

/* CAM is the ?cam= pose: SIX parts x,z,y,yaw,pitch,tHours (RP1 trap); the
 * page boots flying at it, so the pass needs no setPose. */

const QUIET = `(() => { const i = window.__STRAND.info(); const t = i.tree;
  return i.holes === 0 && i.pending === 0 && i.inFlight === 0 &&
    t.streaming === false && (t.pending === undefined || t.pending === 0); })()`;

/** March every row's centre ray through the height field; stamp r.dist (m). */
const MARCH = `window.__STRAND.frameRec.get(false).then((g) => {
  const H = (x, z) => window.__STRAND.heightAt(x, z);
  for (const r of g.rows) {
    const [ya, pi] = r.rot;
    const cp = Math.cos(pi);
    const dx = -Math.sin(ya) * cp, dy = Math.sin(pi), dz = -Math.cos(ya) * cp;
    r.dist = -1;
    for (let t = 20; t <= 1500; t += 5) {
      if (r.cam[1] + dy * t <= H(r.cam[0] + dx * t, r.cam[2] + dz * t)) { r.dist = t; break; }
    }
  }
  return g.rows.length;
})`;

/** Last recorded camera (x,z) and yaw - the recorder is already armed. */
const LASTROW = 'window.__STRAND.frameRec.get(false).then((g) => g.rows.at(-1) || null)';
const camXZ = (page) => page.evaluate(LASTROW).then((r) => (r ? [r.cam[0], r.cam[2]] : [0, 0]));
const yawOf = (page) => page.evaluate(LASTROW).then((r) => (r ? r.rot[0] : 0));

/** Synthetic window key/pointer events - the player listens on window, so the
 * handler (and the per-sim-step input sampling) is IDENTICAL to a real key;
 * used when CDP-dispatched keys do not reach the page. */
const synthKey = (page, type, code) =>
  page.evaluate(`window.dispatchEvent(new KeyboardEvent('${type}', { code: '${code}', bubbles: true }))`);
async function synthDrag(page, steps) {
  const ev = (t, x) =>
    `window.dispatchEvent(new PointerEvent('${t}', { clientX: ${x}, clientY: 540, bubbles: true, pointerId: 1, button: 0 }))`;
  await page.evaluate(ev('pointerdown', 960));
  for (let i = 1; i <= steps; i++) await page.evaluate(ev('pointermove', 960 + i * 12));
  await page.evaluate(ev('pointerup', 960 + steps * 12));
}

/** Pick the crop that is MOSTLY trees at this pose: per candidate, two
 * frames with trees, hold(), hide the tree stream, two frames, crossDiff at
 * the (static) camera - treePx/(w*h) is the tree-pixel coverage. Planner
 * 05:30: the strip crop must be > 50 % tree pixels at 300-700 m depth. */
async function pickCrop(page, log) {
  const CANDS = [
    [160, 520, 440, 160], [80, 560, 440, 160], [0, 520, 440, 160],
    [120, 560, 440, 160], [280, 540, 440, 160], [320, 500, 440, 160]
  ];
  let best = { c: CANDS[0], cov: -1 };
  for (const c of CANDS) {
    const arm = (n) =>
      `window.__STRAND.frameRecStart({ crops: [{ x: ${c[0]}, y: ${c[1]}, w: ${c[2]}, h: ${c[3]} }], maxFrames: ${n}, keepRaw: true })`;
    await page.evaluate(arm(2));
    await new Promise((r) => setTimeout(r, 300));
    await page.evaluate('window.__STRAND.frameRec.hold()');
    await page.evaluate("window.__STRAND.frameRecSwitch('notrees', true)");
    await new Promise((r) => setTimeout(r, 300));
    await page.evaluate(arm(2));
    await new Promise((r) => setTimeout(r, 300));
    const d = await page.evaluate('window.__STRAND.frameRec.crossDiff(24)');
    const px = d.reduce((t, r) => t + Math.max(0, r.treePx), 0) / Math.max(1, d.length);
    const cov = px / (c[2] * c[3]);
    log('crop', c.join(','), 'tree cover', (cov * 100).toFixed(0) + '%');
    if (cov > best.cov) best = { c, cov };
    await page.evaluate("window.__STRAND.frameRecSwitch('notrees', false)");
    if (cov >= 0.5) break;
  }
  await page.evaluate('window.__STRAND.frameRecStop()');
  log('crop picked', best.c.join(','), (best.cov * 100).toFixed(0) + '% trees');
  return best;
}

/** Hold W for SECS - CDP first, synthetic fallback; returns the channel used. */
async function tryW(page, log) {
  await page.keyboard.down('KeyW');
  const [x0, z0] = await camXZ(page);
  await new Promise((r) => setTimeout(r, 1200));
  const [x1, z1] = await camXZ(page);
  const dCdp = Math.hypot(x1 - x0, z1 - z0);
  await page.keyboard.up('KeyW');
  if (dCdp >= 1) {
    await new Promise((r) => setTimeout(r, SECS * 1000));
    const [x2, z2] = await camXZ(page);
    log('W via CDP, held', Math.hypot(x2 - x1, z2 - z1).toFixed(1), 'm more');
    return 'cdp';
  }
  await synthKey(page, 'keydown', 'KeyW');
  const [x3, z3] = await camXZ(page);
  await new Promise((r) => setTimeout(r, SECS * 1000));
  const [x4, z4] = await camXZ(page);
  await synthKey(page, 'keyup', 'KeyW');
  const dSyn = Math.hypot(x4 - x3, z4 - z3);
  log('W via synthetic', dSyn.toFixed(1), 'm');
  return dSyn >= 1 ? 'synth' : 'none';
}

/** Yaw sweep - CDP mouse moves first, synthetic pointer drag fallback. */
async function tryYaw(page, log) {
  const y0 = await yawOf(page);
  for (let i = 1; i <= 4; i++) await page.mouse.move(960 + i * 12, 540);
  await new Promise((r) => setTimeout(r, 250));
  if (Math.abs((await yawOf(page)) - y0) > 0.01) {
    for (let i = 5; i <= SWEEP * 30; i++) await page.mouse.move(960 + i * 12, 540);
    log('yaw via CDP');
    return 'cdp';
  }
  await synthDrag(page, SWEEP * 30);
  log('yaw via synthetic drag', ((await yawOf(page)) - y0).toFixed(2), 'rad');
  return 'synth';
}

/** Arm, fly straight --secs, sweep yaw --sweep seconds, drain rows + sheet. */
async function flyPass(page, log, CROP) {
  await page.evaluate(
    `window.__STRAND.frameRecStart({ crops: [{ x: ${CROP[0]}, y: ${CROP[1]}, w: ${CROP[2]}, h: ${CROP[3]} }],
      maxFrames: 420, keepRaw: true })`
  );
  await page.mouse.click(960, 540);
  const lock = await page.evaluate('document.pointerLockElement !== null');
  await new Promise((r) => setTimeout(r, 300));
  // F is synthetic on purpose: CDP key events never reach this harness page
  // (pointerlock false, CDP W moved 0 m - proven 05:28 run); the window
  // handler toggles fly mode exactly as a real key would.
  log('F toggle test', await page.evaluate(`(() => {
    const rs = window.__APP?.systems ?? [];
    const r = rs.find((s) => s.rig)?.rig;
    if (!r) return 'norig';
    const m0 = r.mode;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyF' }));
    return m0 + '->' + r.mode + ' rigs:' + rs.filter((s) => s.rig).length;
  })()`));
  const ch = await tryW(page, log);
  const yawCh = await tryYaw(page, log);
  await new Promise((r) => setTimeout(r, 250));
  const n = await page.evaluate(MARCH);
  const jpg = await page.evaluate(
    `window.__STRAND.frameRec.sheet(${SHEET_FROM}, ${SHEET_N}, 3, 12,
      (r) => 'f' + r.f + ' z' + r.cam[2] + ' d' + r.dist + 'm')`
  );
  const rows = await page.evaluate('window.__STRAND.frameRec.get(false).then((g) => g.rows)');
  await page.evaluate('window.__STRAND.frameRecStop()');
  log('pass frames', n, 'W channel', ch, 'yaw channel', yawCh, 'pointerlock', lock);
  return { rows, jpg };
}

const query = (BOOT === 'A' ? '&tree3d=0' : '&tree3d=1') + `&cam=${CAM}`;

const summary = await runStrandProbe(
  { root: ROOT, seed: Number(SEED), query, viewport: VP, onError: (t, m) => log('pageerr', t, m) },
  async ({ page, backend }) => {
    await warmSettleQuiet(page, log);
    await page.waitForFunction(QUIET, { timeout: 90000, polling: 250 }).catch(() => log('quiet timeout'));
    const pick = CROP.length === 4 ? { c: CROP, cov: -1 } : await pickCrop(page, log);
    const p1 = await flyPass(page, log, pick.c);
    fs.writeFileSync(path.join(OUT, 'rows_pass1.json'), JSON.stringify(p1.rows));
    if (p1.jpg) fs.writeFileSync(path.join(OUT, `strip_${BOOT}.jpg`), Buffer.from(p1.jpg.split(',')[1], 'base64'));
    const rows = p1.rows;
    const d = rows.map((r) => r.dist).filter((v) => v > 0);
    const med = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : -1);
    const sheet = rows.slice(SHEET_FROM, SHEET_FROM + SHEET_N);
    return {
      boot: BOOT, backend, frames: rows.length,
      rebuilds: rows.filter((r) => r.ev & 1).length,
      distMed: med(d),
      sheetDistMin: Math.min(...sheet.map((r) => r.dist)),
      sheetDistMax: Math.max(...sheet.map((r) => r.dist)),
      farMed: med(rows.map((r) => r.crops[0]?.ch ?? -1).filter((v) => v >= 0)),
      sheetFrom: SHEET_FROM, crop: pick.c, treeCover: +pick.cov.toFixed(2),
      movedM: rows.length > 1
        ? +Math.hypot(rows.at(-1).cam[0] - rows[0].cam[0], rows.at(-1).cam[2] - rows[0].cam[2]).toFixed(1) : 0
    };
  }
);
console.log(JSON.stringify(summary));
