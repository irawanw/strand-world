/* record_walk.mjs - record a smooth video of the game from any URL, on the 3060.
 * Purpose: the user's review clips ("record me 60fps 1080p from this point go forward
 * with crouch for 2 minutes .. create script so we can use many time").
 * How: frame-exact, not screen capture. requestAnimationFrame is put on a manual clock
 * once the page has streamed in; every video frame advances game time by exactly
 * 1/fps, runs the frame, grabs it as JPEG and pipes it to ffmpeg. The clip therefore
 * plays at a true 60 fps whatever speed the 3060 renders at (rendering takes longer
 * than real time; streaming workers run on real time, so they get MORE time per game
 * second than a player would - pops caused by slow streaming can hide; pops caused by
 * LOD / range decisions still show).
 * Usage (on the 3060, from ~/strand-pv):
 *   node record_walk.mjs --url '<game url>' [--secs 120] [--fps 60] [--size 1920x1080]
 *        [--keys KeyW] [--crouch 1] [--hud 1] [--warm 4] [--out /var/tmp/strand/rec/clip.mp4] [--q 26]
 * --hud 1 keeps `debug=1` (HUD + panel) in the clip; by default it is stripped (its fps
 * readout is meaningless on the manual clock). --warm: game seconds run standing still
 * before the clip starts, so the first frame is streamed in.
 * --keys: comma list of key codes held for the whole clip (KeyW forward, KeyA/KeyD
 * strafe, ShiftLeft fast). --crouch 1 adds &crouch=1 (walk mode starts crouched).
 * Raw output stays on the 3060 (bench-off-Samsung rule); only the mp4 is copied back. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, closeChrome } from './lib/chrome.mjs';
import { openAppPage, gotoApp, waitForStrand, settle } from './lib/page.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
let URL_ = arg('url', '');
if (!URL_) { console.error('need --url'); process.exit(2); }
const SECS = Number(arg('secs', '120'));
const FPS = Number(arg('fps', '60'));
const [W, H] = arg('size', '1920x1080').split('x').map(Number);
const KEYS = arg('keys', 'KeyW').split(',').filter(Boolean);
const OUT = arg('out', `/var/tmp/strand/rec/walk_${Date.now()}.mp4`);
const CQ = arg('q', '26');
const WARM = Number(arg('warm', '4'));
if (arg('hud', '0') !== '1') URL_ = URL_.replace(/([?&])debug=1&?/, '$1').replace(/[?&]$/, '');
if (arg('crouch', '0') === '1' && !/[?&]crouch=/.test(URL_)) URL_ += '&crouch=1';
if (!/[?&]quality=/.test(URL_)) URL_ += '&quality=high';
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const log = (...a) => console.log('[rec]', ...a);

/* The manual clock: until __rec.manual is set, rAF and performance.now are the real
 * ones (boot, streaming, settle run normally). After that the host steps time. */
const CLOCK = `(() => {
  const realRaf = window.requestAnimationFrame.bind(window);
  const realNow = performance.now.bind(performance);
  const R = window.__rec = { manual: false, t: 0, q: [] };
  window.requestAnimationFrame = (cb) => {
    if (R.manual) { R.q.push(cb); return R.q.length; }
    return realRaf((ts) => cb(ts));
  };
  performance.now = () => (R.manual ? R.t : realNow());
  R.start = () => { R.t = realNow(); R.manual = true; };
  R.step = (ms) => {
    R.t += ms;
    const q = R.q; R.q = [];
    for (const cb of q) cb(R.t);
    return q.length;
  };
})();`;

const total = Math.round(SECS * FPS);
const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
  '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
  '-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', CQ, '-pix_fmt', 'yuv420p',
  '-movflags', '+faststart', OUT], { stdio: ['pipe', 'inherit', 'inherit'] });

const browser = await launchChrome({ protocolTimeout: 600000 });
try {
  const { page, errors } = await openAppPage(browser, {
    viewport: { width: W, height: H, deviceScaleFactor: 1 },
    onError: (t, m) => log('pageerr', t, m)
  });
  await page.evaluateOnNewDocument(CLOCK);
  log('url', URL_);
  await gotoApp(page, URL_);
  await waitForStrand(page);
  await settle(page);
  log('keys', KEYS.join('+'), `${total} frames @ ${FPS} fps, ${W}x${H}, warm ${WARM} s`);
  const cdp = await page.createCDPSession();
  await page.evaluate('window.__rec.start()');
  for (let f = 0; f < WARM * FPS; f++) await page.evaluate(`window.__rec.step(${1000 / FPS})`);
  await settle(page);
  for (const k of KEYS)
    await page.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { code: '${k}', bubbles: true }))`);
  const stepMs = 1000 / FPS;
  const t0 = Date.now();
  for (let f = 0; f < total; f++) {
    await page.evaluate(`window.__rec.step(${stepMs})`);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
    if (!ff.stdin.write(Buffer.from(data, 'base64')))
      await new Promise((r) => ff.stdin.once('drain', r));
    if (f % (FPS * 10) === 0) {
      const cam = await page.evaluate(
        '(() => { const i = window.__STRAND.info(); return [i.camX, i.camY, i.camZ].map((v) => v.toFixed(1)).join(","); })()');
      log(`frame ${f}/${total}  game ${(f / FPS).toFixed(0)} s  wall ${((Date.now() - t0) / 1000).toFixed(0)} s  cam ${cam}`);
    }
  }
  for (const k of KEYS)
    await page.evaluate(`window.dispatchEvent(new KeyboardEvent('keyup', { code: '${k}', bubbles: true }))`);
  if (errors.length) log('page errors:', errors.slice(0, 5).join(' | '));
} finally {
  ff.stdin.end();
  await closeChrome(browser);
}
await new Promise((r) => ff.on('close', r));
log('done', OUT, `${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB`);
