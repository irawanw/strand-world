/* eslint-disable no-undef -- the arrows handed to p.evaluate() run in the PAGE. */
// lod_probe.mjs - walk (or fly) the deployed URL like a player with window.__LODPROBE
// following chosen trees/palms/bushes/rocks; prints the per-instance change timeline.
// argv: secs url ; env PER (instances per kind), MINM, MAXM; FLOWERS (stems, 0 = off),
// FMINM, FMAXM (flower pick band, metres ahead), FCONE, FWAITMS; MODE=walk|fly (WALK=1 = walk);
// SETPOSE x,z,yaw,pitch[,tod=8.4] re-seats the player on the ground after boot; SETTLEMS; SHOT;
// SERVE_DIST=1: `u` is a PATH, served from ./dist on 127.0.0.1 by this script (the build staged
//   by `tools/golden.mjs --localDist`), so a gate can measure a CANDIDATE build - /preview may
//   only move once every gate passed, and a probe of the deployed page proves nothing about it.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { chromeArgs } from './chrome-flags.mjs';
import { serveCoop } from './lib/serveAndBoot.mjs';
const [secs, u0] = process.argv.slice(2);
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
let server = null;
let u = u0;
if (process.env.SERVE_DIST === '1') {
  // serveCoop: same COOP/COEP headers as the deployed site (SharedArrayBuffer),
  // and the 404-safe read-first server - the copy that lived here moved there
  // when scene_dump.mjs (P2f) needed the same thing.
  server = await serveCoop(DIST);
  u = `http://127.0.0.1:${server.address().port}${u0}`;
}
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true,
  args: [...chromeArgs('webgl', { angle: process.env.ANGLE || 'gl-egl' })] });
try {
  const p = await b.newPage();
  await p.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  await p.goto(u, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await p.waitForFunction('window.__LODPROBE && !document.getElementById("loader")', { timeout: 40000 });
  if (process.env.SETPOSE) {
    // x,z,yaw,pitch with no y: the rig stands on the height field (pop_detect's re-seat)
    const [x, z, yaw, pitch, tod] = process.env.SETPOSE.split(',').map(Number);
    await p.evaluate((q) => window.__STRAND.setPose(q), { x, z, yaw, pitch, timeOfDay: tod ?? 8.4 });
  }
  await new Promise((r) => setTimeout(r, Number(process.env.SETTLEMS || 4000)));
  const n = await p.evaluate((a, c, d) => window.__LODPROBE.start(a, c, d),
    Number(process.env.PER || 12), Number(process.env.MINM || 30), Number(process.env.MAXM || 600));
  const forbInfo = () => p.evaluate(() => {
    const f = window.__STRAND?.info?.().forb;
    return f ? { plants: f.plants, cellsPerS: f.cellsPerS, species: f.species } : null;
  });
  const forbAtStart = await forbInfo();
  await p.mouse.click(960, 540);
  // MODE walk|fly: the fly flag updates on the next player update after the click, so
  // wait frames before reading it, toggle with F if it is not the asked mode, and re-read
  const frames = (n) => p.evaluate((k) => new Promise((res) => {
    let i = 0;
    const f = () => (++i >= k ? res() : requestAnimationFrame(f));
    requestAnimationFrame(f);
  }), n);
  const isFlying = () => p.evaluate(() => !!window.__STRAND?.info?.().player?.flying);
  await frames(10);
  const want = process.env.MODE || (process.env.WALK === '1' ? 'walk' : '');
  if (want && (await isFlying()) !== (want === 'fly')) {
    await p.keyboard.press('KeyF');
    await frames(10);
  }
  const flyingAtStart = await isFlying();
  // STARTSHOT: the route-start frame, before a single metre is flown (P2b A/B pair)
  if (process.env.STARTSHOT) await p.screenshot({ path: process.env.STARTSHOT, type: 'jpeg', quality: 85 });
  await p.keyboard.down('KeyW');
  const t0 = Date.now();
  // fps over the movement window: in-page rAF ticks (the probe's own clock), so
  // the box load each A/B run ran under is in the same JSON line as its counts.
  // P2b: percentiles too - p50 is the feel, p05 (5th-percentile instantaneous fps)
  // is the worst frame band a player crosses; the average hides a hitch in its tail.
  const fpsP = p.evaluate((ms) => new Promise((res) => {
    const t = performance.now();
    const inst = [];
    let last = t;
    let n = 0;
    const f = () => {
      const now = performance.now();
      const dt = now - last;
      last = now;
      n++;
      if (dt > 0 && inst.length < 100000) inst.push(1000 / dt);
      const e = now - t;
      if (e >= ms) {
        const srt = [...inst].sort((a, b) => a - b);
        const at = (q) => (srt.length ? +srt[Math.min(srt.length - 1, Math.floor(q * srt.length))].toFixed(1) : null);
        res({ avg: +(n / (e / 1000)).toFixed(1), p50: at(0.5), p05: at(0.05) });
      } else requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  }), Math.max(1000, Number(secs) * 1000)).catch(() => null);
  let nf = 0;
  let forbAtFlowerStart = null;
  if (Number(process.env.FLOWERS || 0) > 0) {
    // the flower field draws nothing until the player moves (measured: 0 plants standing
    // after load, 1506 after 8 s walking), so flowers are picked once the walk has begun
    await p.waitForFunction('(window.__STRAND?.info?.().forb?.plants ?? 0) > 0', { timeout: 10000 })
      .catch(() => {});
    await new Promise((r) => setTimeout(r, Number(process.env.FWAITMS || 1500)));
    forbAtFlowerStart = await forbInfo();
    nf = await p.evaluate((a, c, d, e) => window.__LODPROBE.startFlowers(a, c, d, e),
      Number(process.env.FLOWERS), Number(process.env.FMINM || 2), Number(process.env.FMAXM || 40),
      Number(process.env.FCONE || 0.8));
  }
  await new Promise((r) => setTimeout(r, Math.max(0, Number(secs) * 1000 - (Date.now() - t0))));
  await p.keyboard.up('KeyW');
  const fps = await fpsP;
  const rep = await p.evaluate(() => window.__LODPROBE.report());
  const stats = await p.evaluate(() => window.__LODPROBE.stats?.() ?? null);
  // per stream at the END of the run: the distance scale the budget settled at and
  // the lifetime instance-cap hits (0 = the cap never dropped a cell). Optional so
  // an older deployed page still answers.
  const streams = await p.evaluate(() => window.__LODPROBE.streams?.() ?? []);
  const flowers = nf ? await p.evaluate(() => window.__LODPROBE.reportFlowers()) : [];
  const forbAtEnd = await forbInfo();
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT, type: 'jpeg', quality: 80 });
  console.log(JSON.stringify({ tracked: n, report: rep, stats, fps, streams, flyingAtStart, forbAtStart, forbAtFlowerStart, forbAtEnd, flowersTracked: nf, flowers }));
} finally { await b.close(); server?.close(); }
