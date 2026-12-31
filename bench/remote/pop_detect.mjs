/* pop_detect.mjs - the S0 grass-pop detector (runs on the 3060 via tools/pop_detect.mjs).
 * Purpose: find pops as NUMBERS, not by eye. Walk ON FOOT from a pose for --dist
 * metres at walking speed, capture a frame about every --everyMs, and report the
 * screen tiles whose GRASS pixel count jumped UP in one step and STAYED up.
 * Grass pixel: green-dominant (G > R + margin and G > B + margin), so the metric
 * follows blades and ignores terrain lighting and the brown path.
 * Why a tile count and not a shifted pixel diff: the camera translation is what
 * moves the image, and shifting a frame by a sub-pixel, yaw-dependent offset creates
 * its own edges. A steady walk slides the same blades across tile borders, which
 * moves a tile's grass count SLOWLY and mostly DOWNWARD as grass leaves the bottom of
 * the frame; a streamed patch landing, a tier switch, or a density-range change makes
 * a tile gain blades it did not have. So the rule is a PERSISTENT RISE against the
 * recent level, which is what the user describes as grass "coming out":
 *   level = median(grassPx of the previous --medianK frames of that tile)
 *   pred  = last sample + its slope over that window (the smooth continuation)
 *   POP   when grassPx - pred > max(--minPx, --pct * level) AND the next --persist
 *         frames all stay at or above pred + half the jump.
 * The slope term is not decoration: walking TOWARD grass raises a tile's count every
 * frame, and a jump measured against the median of a rising window calls that steady
 * approach a pop. Extrapolating absorbs the ramp and leaves a STEP.
 * A rise that does not persist is reported as a BLIP (camera motion, wind, a
 * transient), never as a pop, and it does not fail the run.
 * Capture uses CDP Page.screencastFrame (a JPEG pushed as the frame presents),
 * because page.screenshot costs ~900 ms and would sample 1 m apart at walking speed -
 * far too coarse to call a one-frame change a pop. Frames are thinned to --everyMs.
 * Inputs: --pose x,z,yaw,pitch[,timeOfDay] (no y: the rig walks, never flies),
 *   --dist metres, --everyMs, --query (the arms under test), --width/--height,
 *   --tilesX/--tilesY, --pct, --minPx, --medianK, --persist, --grassMargin, --out.
 * Outputs: JSON on stdout (last line) + the file; frames are written to --frames and
 *   the driver pulls them back for the before|after strip.
 * Invariants: seed 7, quality high, deviceScaleFactor 1, vsync ON (what the user
 *   gets); viewport halved (960x540) so a 0.1 s cadence is affordable - the blade
 *   field is per-patch, not per-pixel, so the same blades are in the frame; Chrome is
 *   closed in the finally block and the walk is capped so it cannot hang. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flag, CONVERGED, startStaticServer, launchChrome, closeChrome, openStrandPage } from './lib/harness.mjs';

const argv = process.argv.slice(2);
const QUERY = flag(argv, '--query', '');
const POSE = flag(argv, '--pose', '-1813.72,-4050.18,2.878,-0.28');
const DIST = +flag(argv, '--dist', '6');
const EVERY_MS = +flag(argv, '--everyMs', '100');
const VW = +flag(argv, '--width', '960');
const VH = +flag(argv, '--height', '540');
const TX = +flag(argv, '--tilesX', '6');
const TY = +flag(argv, '--tilesY', '4');
const PCT = +flag(argv, '--pct', '0.06');
const MIN_PX = +flag(argv, '--minPx', '120');
const MEDIAN_K = +flag(argv, '--medianK', '4');
const PERSIST = +flag(argv, '--persist', '2');
const GRASS_MARGIN = +flag(argv, '--grassMargin', '8');
const SAMPLE = +flag(argv, '--sample', '8');
const WALK_CAP_S = +flag(argv, '--walkCapS', '30');
/* --mode hold: the no-motion variant. Teleport --stepM metres along the yaw, then
 * stand STILL for --holdS s while the world streams around the new position. Any tile
 * whose grass rises during that still window rose because a streamed cell LANDED, not
 * because the camera moved - the cleanest possible birth measurement, and the exact
 * shape of the user's complaint (a block of grass appears where there was none).
 * The comparison level is the first frame of the window: the view right after the
 * jump, before the new cells are built. */
const MODE = flag(argv, '--mode', 'walk');
const JUMPS = +flag(argv, '--jumps', '3');
const STEP_M = +flag(argv, '--stepM', '8');
const HOLD_S = +flag(argv, '--holdS', '3');
const FRAMES = flag(argv, '--frames', 'pop_frames');
const OUT = flag(argv, '--out', 'pop_detect.json');

const log = (...a) => console.error('[pop]', ...a);
const p = POSE.split(',').map(Number);
const [PX, PZ, PYAW, PPITCH] = [p[0], p[1], p[2], p[3]];
const TOD = p.length > 4 ? p[4] / 24 : 0.5;
const TILE_PX = (VW / TX) * (VH / TY);
fs.rmSync(FRAMES, { recursive: true, force: true });
fs.mkdirSync(FRAMES, { recursive: true });
const t0 = Date.now();
const shots = [];
const jumpWindows = [];
let walkM;
let endReason;

const server = await startStaticServer({ root: path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist') });
try {
  const b = await launchChrome({ gpu: 'webgl', uncapped: false, protocolTimeout: 1800000 });
  try {
    const bootCam = `${PX},${PZ},19.25,${PYAW},${PPITCH}`;
    const { page } = await openStrandPage(b, {
      url: server.url,
      query: `bench=1&seed=7&quality=high&cam=${bootCam}${QUERY}`,
      viewport: { width: VW, height: VH },
      gotoTimeout: 60000
    });
    try { await page.waitForFunction(CONVERGED, { timeout: 20000 }); } catch { log('boot unsettled'); }
    /* Re-seat with no y: the rig stands on the height field and walks. */
    await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(
      { x: PX, z: PZ, yaw: PYAW, pitch: PPITCH, timeOfDay: TOD })})`);
    await page.evaluate(`(() => { window.__M = { frames: async (n) => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame); } }; })()`);
    await page.evaluate('window.__M.frames(45)');

    /* Screencast: one JPEG per presented frame, acked immediately. */
    const cdp = await page.createCDPSession();
    let lastPos = await page.evaluate('window.__APP.camera.position.toArray()');
    cdp.on('Page.screencastFrame', (ev) => {
      shots.push({ t: Date.now(), b64: ev.data, x: lastPos[0], z: lastPos[2] });
      cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {});
    });
    await cdp.send('Page.startScreencast', {
      format: 'jpeg', quality: 70, maxWidth: VW, maxHeight: VH, everyNthFrame: 1
    });
    /* Seconds of screencast at the current pose; shots already holds earlier ones. */
    const cast = async (seconds) => {
      const start = Date.now();
      while ((Date.now() - start) / 1000 < seconds) {
        lastPos = await page.evaluate('window.__APP.camera.position.toArray()');
        await new Promise((r) => setTimeout(r, Math.min(40, EVERY_MS)));
      }
    };

    if (MODE === 'hold') {
      const dx = Math.sin(PYAW), dz = Math.cos(PYAW);
      for (let j = 1; j <= JUMPS; j++) {
        const x = PX + dx * STEP_M * j, z = PZ + dz * STEP_M * j;
        await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(
          { x, z, yaw: PYAW, pitch: PPITCH, timeOfDay: TOD })})`);
        await page.evaluate('window.__M.frames(3)');
        jumpWindows.push({ jump: j, from: shots.length });
        void j;
        await cast(HOLD_S);
        walkM = STEP_M * j;
      }
      endReason = 'jumps';
    } else {
      await page.keyboard.down('KeyW');
      const start = Date.now();
      for (;;) {
        lastPos = await page.evaluate('window.__APP.camera.position.toArray()');
        walkM = Math.hypot(lastPos[0] - PX, lastPos[2] - PZ);
        if (walkM >= DIST) { endReason = 'dist'; break; }
        if ((Date.now() - start) / 1000 > WALK_CAP_S) { endReason = 'cap'; break; }
        await new Promise((r) => setTimeout(r, Math.min(40, EVERY_MS)));
      }
      await page.keyboard.up('KeyW');
    }
    await cdp.send('Page.stopScreencast');
    await page.close();
  } finally { await closeChrome(b); }
} finally { server.close(); }

/* Thin the cast to about every --everyMs and write the kept frames as JPEGs. */
const kept = [];
let nextT = 0;
const jumpOf = (i) => {
  let j = 0;
  for (const w of jumpWindows) if (i >= w.from) j = w.jump;
  return j;
};
for (const [si, s] of shots.entries()) {
  if (s.t < nextT) continue;
  nextT = s.t + EVERY_MS;
  const file = `f${String(kept.length).padStart(3, '0')}.jpg`;
  fs.writeFileSync(path.join(FRAMES, file), Buffer.from(s.b64, 'base64'));
  kept.push({ file, jump: jumpOf(si), x: +s.x.toFixed(3), z: +s.z.toFixed(3) });
}
log('cast', shots.length, 'frames -> kept', kept.length, '| walked', walkM.toFixed(2),
  'm |', endReason, '| wall', ((Date.now() - t0) / 1000).toFixed(1), 's');

/* Runs in the browser, so it is a string, not a node closure: `new Image` and
 * `document` do not exist here, and the house style for page-side code is a string
 * handed to page.evaluate (see fps_gate.mjs INSTALL). The frame bytes are inlined in
 * the expression because puppeteer applies extra args only to a function object. */
const ANALYSE = `(async (b64) => {
  const img = new Image();
  img.src = 'data:image/jpeg;base64,' + b64;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = ${TX * SAMPLE}; c.height = ${TY * SAMPLE};
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const cells = new Array(${TX * TY}).fill(0);
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      const k = (y * c.width + x) * 4;
      if (d[k + 1] > d[k] + ${GRASS_MARGIN} && d[k + 1] > d[k + 2] + ${GRASS_MARGIN}) {
        cells[((y / ${SAMPLE}) | 0) * ${TX} + (((x / ${SAMPLE}) | 0))]++;
      }
    }
  }
  return cells;
})`;

const grid = [];
const b2 = await launchChrome({ gpu: 'webgl', uncapped: false, protocolTimeout: 600000 });
try {
  const page = await b2.newPage();
  await page.goto('about:blank');
  const scale = TILE_PX / (SAMPLE * SAMPLE);
  for (const [i, f] of kept.entries()) {
    const b64 = fs.readFileSync(path.join(FRAMES, f.file)).toString('base64');
    const cells = await page.evaluate(`${ANALYSE}(${JSON.stringify(b64)})`);
    grid.push({ i, ...f, grassPx: cells.map((c) => Math.round(c * scale)) });
  }
} finally { await closeChrome(b2); }

const median = (a) => {
  const s = a.slice().sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const pops = [];
const blips = [];
for (let i = MEDIAN_K; i < grid.length; i++) {
  const cur = grid[i];
  for (let t = 0; t < TX * TY; t++) {
    if (grid[i].jump !== grid[i - MEDIAN_K].jump) continue;
    const win = grid.slice(i - MEDIAN_K, i).map((g) => g.grassPx[t]);
    const m = median(win);
    /* Compare against the SMOOTH continuation, not the level: walking toward grass
     * raises a tile's count every frame, and a rise measured against the median of a
     * rising window flags that steady approach as a pop. The extrapolation of the
     * last MEDIAN_K samples (level + its slope) absorbs that ramp, so what is left is
     * a STEP: blades that were not there and now are. */
    const slope = (win[MEDIAN_K - 1] - win[0]) / (MEDIAN_K - 1);
    const pred = win[MEDIAN_K - 1] + slope;
    const d = cur.grassPx[t] - pred;
    if (d <= Math.max(MIN_PX, PCT * m)) continue;
    const after = grid.slice(i + 1, i + 1 + PERSIST).map((g) => g.grassPx[t]);
    const held = after.length === PERSIST && after.every((a) => a >= pred + d / 2);
    const rec = { frame: cur.i, tile: t, tileXY: [t % TX, (t / TX) | 0], grassPx: cur.grassPx[t],
      levelPx: Math.round(m), predPx: Math.round(pred), deltaPx: Math.round(d), deltaPct: m > 0 ? +(d / m).toFixed(3) : null,
      jump: cur.jump, x: cur.x, z: cur.z, walkedM: +Math.hypot(cur.x - PX, cur.z - PZ).toFixed(2) };
    (held ? pops : blips).push(rec);
  }
}

const out = {
  meta: { query: QUERY, pose: POSE, mode: MODE, jumps: MODE === 'hold' ? JUMPS : 0,
    stepM: STEP_M, holdS: HOLD_S, distM: DIST, everyMs: EVERY_MS, res: `${VW}x${VH}`,
    tiles: `${TX}x${TY}`, pct: PCT, minPx: MIN_PX, medianK: MEDIAN_K, persist: PERSIST,
    grassMargin: GRASS_MARGIN,
    rule: `grassPx(tile) - (last + slope of prev ${MEDIAN_K}) > max(${MIN_PX} px, ` +
      `${(PCT * 100).toFixed(0)} % of median level) AND held for ${PERSIST} frames; a rise ` +
      `that does not hold, or that only continues the ramp, is a blip` },
  frames: grid.length, castFrames: shots.length, walkedM: +walkM.toFixed(2), endReason,
  wallS: +((Date.now() - t0) / 1000).toFixed(1),
  pops, blips, popFrames: new Set(pops.map((r) => r.frame)).size,
  pass: pops.length === 0
};
fs.writeFileSync(OUT, JSON.stringify({ ...out, grid }, null, 1));
log('pop regions', pops.length, 'in', out.popFrames, 'frames | blips', blips.length);
console.log(JSON.stringify(out));
