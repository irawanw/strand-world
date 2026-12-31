/* cloud_flicker.mjs - still-camera cloud flicker meter on the 3060.
 * Purpose: PLAYBOOK_CLOUD_V2 A0/A1/A6 - separate temporal march noise (crawl)
 *   from real cloud drift by measuring first and second temporal differences of
 *   a still sequence of uncapped WebGPU readback plates.
 * Inputs: <url with cam> [--frames=12] [--gapMs=100] [--settle=20000]
 *   [--crop=x,y,w,h] [--out=dir]. One Chrome load, no user input after settle.
 * Outputs: <out>/first.png and last.png (if --out), plus one JSON line
 *   {temporal, t2, drift, cloudMs, errCount, frames, gapMs, settle, crop, backend}.
 * Invariants: luma = 0.2126 R + 0.7152 G + 0.0722 B on 8-bit sRGB readback;
 *   temporal = mean |I_t - I_{t-1}|; t2 = mean |I_{t+1} - 2 I_t + I_{t-1}|
 *   (second difference cancels smooth drift and isolates per-frame crawl);
 *   drift = mean |I_last - I_first|. Uses openCloudSession (same launch flags
 *   as cloud_motion.mjs) under flock ~/strand-golden.lock. How to change safely:
 *   keep the metric definitions locked across checkpoints, add fields additively. */
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { openCloudSession } from './lib/cloudSession.mjs';
import { closeChrome } from './lib/harness.mjs';
import { cloudFlag } from './lib/cloudWait.mjs';

const argv = process.argv.slice(2);
const flag = (n, d) => cloudFlag(argv, n, d);
const url = argv[0];
const frames = Number(flag('frames', '12'));
const gapMs = Number(flag('gapMs', '100'));
const settle = Number(flag('settle', '20000'));
const cropRaw = flag('crop', '0,0,1360,765').split(',').map(Number);
const out = flag('out', '');
const saveAll = flag('saveAll', '0') === '1';
if (!url) { console.error('usage: cloud_flicker.mjs <url with cam> [--frames=12] ...'); process.exit(2); }
if (out) fs.mkdirSync(out, { recursive: true });

/** Decode the app's WebGPU captureFrame data URL to an 8-bit PNG object. */
function decode(dataUrl) {
  return PNG.sync.read(Buffer.from(String(dataUrl).split(',')[1], 'base64'));
}

/** Mean absolute luma differences over a crop: temporal, t2, drift. */
function measure(imgs, x, y, w, h) {
  const n = imgs.length;
  const lum = imgs.map((im) => {
    const a = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      const row = (y + j) * im.width + x;
      for (let i = 0; i < w; i++) {
        const p = (row + i) * 4;
        a[j * w + i] = 0.2126 * im.data[p] + 0.7152 * im.data[p + 1] + 0.0722 * im.data[p + 2];
      }
    }
    return a;
  });
  let temporal = 0, t2 = 0, drift = 0;
  for (let t = 1; t < n; t++) {
    for (let k = 0; k < w * h; k++) temporal += Math.abs(lum[t][k] - lum[t - 1][k]);
  }
  for (let t = 1; t < n - 1; t++) {
    for (let k = 0; k < w * h; k++) t2 += Math.abs(lum[t + 1][k] - 2 * lum[t][k] + lum[t - 1][k]);
  }
  for (let k = 0; k < w * h; k++) drift += Math.abs(lum[n - 1][k] - lum[0][k]);
  return {
    temporal: +(temporal / ((n - 1) * w * h)).toFixed(4),
    t2: +(t2 / (Math.max(1, n - 2) * w * h)).toFixed(4),
    drift: +(drift / (w * h)).toFixed(4)
  };
}

const { browser, page, errs, backend } = await openCloudSession(url);
try {
  await new Promise((r) => setTimeout(r, settle));
  const imgs = [];
  for (let i = 0; i < frames; i++) {
    imgs.push(decode(await page.evaluate('window.__STRAND.captureFrame()')));
    if (i < frames - 1) await new Promise((r) => setTimeout(r, gapMs));
  }
  if (out) {
    fs.writeFileSync(path.join(out, 'first.png'), PNG.sync.write(imgs[0]));
    fs.writeFileSync(path.join(out, 'last.png'), PNG.sync.write(imgs[imgs.length - 1]));
    if (saveAll) imgs.forEach((im, i) =>
      fs.writeFileSync(path.join(out, `f${String(i).padStart(2, '0')}.png`), PNG.sync.write(im)));
  }
  const [x, y, w, h] = cropRaw;
  const cx = Math.max(0, x), cy = Math.max(0, y);
  const cw = Math.min(w, imgs[0].width - cx), ch = Math.min(h, imgs[0].height - cy);
  const m = measure(imgs, cx, cy, cw, ch);
  const info = await page.evaluate(() => globalThis.window.__STRAND.info());
  console.log(JSON.stringify({
    ...m, cloudMs: info.cloudMs, errCount: errs.length, errors: errs.slice(0, 5),
    frames, gapMs, settle, crop: [cx, cy, cw, ch], backend,
    cam: [info.camX, info.camY, info.camZ].map((v) => +Number(v).toFixed(1))
  }));
} finally {
  await closeChrome(browser);
}
