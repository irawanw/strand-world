/* x10sea_fix_probe.mjs — X10SEA-FIX F1/F2: one WebGPU load of a deployed URL, with WGSL dump.
 * Purpose: reproduce the fragment texture-limit error on the 3060 and keep the generated
 * WGSL modules so the over-limit material can be counted by binding (the planner cannot
 * trust a plain puppeteer canvas shot). `?bench=1` makes the app capture every WGSL module
 * in globalThis.__wgsl; this script ships them home as ws_<i>.txt.
 * Usage: node x10sea_fix_probe.mjs <prefix> <query> [settle-ms]
 * Outputs: shots/<prefix>/<prefix>.jpg, shots/<prefix>/ws_<i>.txt; stdout one JSON line
 *   {prefix, query, loadS, gpu, errCount, errors, wgsl, wgslSizes}.
 * Invariants: one Chrome closed in finally; GPU flags come only from chrome-flags.mjs;
 *   never a local browser (AGENTS.md); no fps/timing measurement.
 * How to change safely: add capture fields, never a second launch or a longer loop. */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { chromeArgs } from './chrome-flags.mjs';
import { savePng } from './lib/capture.mjs';

const [prefix = 'probe', query = '', settle = '10000', two = '0', extra = '4000', dump = ''] = process.argv.slice(2);
const dir = path.join('shots', prefix);
fs.mkdirSync(dir, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  protocolTimeout: 300000,
  // Same test-only flag shot_url.mjs uses: a headless fresh profile occasionally
  // trips Chrome's cert-verifier check on the site (curl verifies clean).
  args: chromeArgs('webgpu', { extra: ['--ignore-certificate-errors'] })
});
const errs = [];
try {
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text().slice(0, 500));
  });
  page.on('pageerror', (e) => errs.push('pageerror ' + String(e).slice(0, 500)));
  await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  const t0 = Date.now();
  // A query starting with http is a FULL url (the /x10far5/ comparison arm).
  const url = query.startsWith('http')
    ? query
    : `https://strand.example.com/x10sea/?${query}`;
  await page.goto(url, {
    waitUntil: 'domcontentloaded', timeout: 30000
  });
  const loadS = ((Date.now() - t0) / 1000).toFixed(1);
  try {
    await page.waitForFunction('window.__STRAND && !document.getElementById("loader")',
      { timeout: Number(settle) });
  } catch { /* the black frame with 203 errors may never clear */ }
  await new Promise((r) => setTimeout(r, Number(extra)));
  let gpu = '?';
  let backend = { actual: 'webgl' };
  let where = {};
  try {
    const i = await page.evaluate(() => globalThis.window.__STRAND.info());
    gpu = JSON.stringify(i.gpu || i.backend || null);
    backend = i.gpuBackend || { actual: 'webgpu' };
    where = { camX: i.camX, camY: i.camY, camZ: i.camZ,
      yaw: i.camYawRad, pitch: i.camPitchRad, poseTod: i.pose?.timeOfDay,
      cpuFrameMs: i.cpuFrameMs, cpuRenderMs: i.cpuRenderMs,
      gpuTimer: i.gpuTimer, programsAfterBoot: i.programsAfterBoot };
  } catch { /* no app info on a failed boot */ }
  // A headless WebGPU canvas is NOT composited: a plain puppeteer screenshot is
  // black. Use the app's readback (the path that made 0950_FINAL_LEVEL).
  await savePng(page, backend, path.join(dir, `${prefix}.png`));
  // C2(a): a second frame 2 s later separates a still-running fade from a fixed pass.
  if (two === '1') {
    await new Promise((r) => setTimeout(r, 2000));
    await savePng(page, backend, path.join(dir, `${prefix}_b.png`));
  }
  // S3: a ground-height profile along the camera's forward ray (hprobe=1).
  let hprof = {};
  if (query.includes('hprobe=1')) {
    try {
      hprof = await page.evaluate(() => {
        const i = globalThis.window.__STRAND.info();
        const yaw = i.camYawRad, x0 = i.camX, z0 = i.camZ;
        const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
        const out = {};
        for (const d of [5, 10, 20, 30, 50, 80, 120, 200]) {
          out[d] = +globalThis.window.__STRAND.heightAt(x0 + fx * d, z0 + fz * d).toFixed(2);
        }
        out.eye = +i.camY.toFixed(2); out.yaw = +yaw.toFixed(3);
        return out;
      });
    } catch { /* none */ }
  }
  // S2: one frame's CPU clocks and the top per-system segments (bench=1 only).
  let cpuSegs = {};
  if (query.includes('bench=1')) {
    try {
      cpuSegs = await page.evaluate(() => {
        const c = globalThis.window.__STRAND.hq0Cpu();
        const p = globalThis.window.__STRAND.hq0Profile();
        const med = (a) => a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0;
        const sums = {};
        for (const s of p.segments) for (const [k, v] of Object.entries(s)) sums[k] = (sums[k] ?? 0) + Number(v);
        const top = Object.entries(sums).sort((a, b) => b[1] - a[1]).slice(0, 5)
          .map(([k, v]) => [k, +(v / Math.max(1, p.segments.length)).toFixed(2)]);
        return { cpuUpdateMs: +med(c.update).toFixed(2), cpuRenderMs: +med(c.render).toFixed(2),
          rafMs: +med(c.raf).toFixed(2), longTasks: c.longTasks, frames: c.frames, top };
      });
    } catch { /* no probe under bench off */ }
  }
  // S1: dump a named sea target's ALPHA as a downsampled PNG. The mirror clears
  // to alpha 0 where nothing was drawn, so a straight edge in the alpha map is
  // the mirror's coverage boundary - the wedge's source. No live-frame effect.
  let dumpInfo = {};
  if (dump) {
    try {
      dumpInfo = await page.evaluate(async (name) => {
        const o = await globalThis.window.__STRAND.seaDump(name);
        const { width: w, height: h, channels: c } = o;
        // WebGPU readRenderTargetPixelsAsync of a HalfFloat target returns the
        // raw 16-bit words; decode them (a GL Uint16Array dump has the same bits).
        const half = (bits) => {
          const s = bits & 0x8000 ? -1 : 1;
          const e = (bits >> 10) & 0x1f, f = bits & 0x3ff;
          if (e === 0) return s * Math.pow(2, -14) * (f / 1024);
          if (e === 31) return f ? 0 : s * 65504;
          return s * Math.pow(2, e - 15) * (1 + f / 1024);
        };
        const isBits = o.data.some((v, i) => i % c === 3 && v > 2);
        const data = isBits ? o.data.map((v) => half(v)) : o.data;
        const SW = 256, SH = Math.max(1, Math.round(256 * h / w));
        const cv = globalThis.document.createElement('canvas'); cv.width = SW; cv.height = SH;
        const ctx = cv.getContext('2d');
        const img = ctx.createImageData(SW, SH);
        for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
          const sx = Math.min(w - 1, Math.floor(x * w / SW));
          // readback row 0 is the bottom on GL; keep that convention here
          const sy = Math.min(h - 1, Math.floor(y * h / SH));
          const o4 = (sy * w + sx) * c;
          const a = data[o4 + 3] ?? 0;
          const g = Math.max(0, Math.min(255, Math.round(a * 255)));
          const k = (y * SW + x) * 4;
          img.data[k] = g; img.data[k + 1] = g; img.data[k + 2] = g; img.data[k + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        const alphaUrl = cv.toDataURL('image/png');
        // second image: tone-mapped RGB of the mirror colour, alpha 0 -> black holes
        for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
          const sx = Math.min(w - 1, Math.floor(x * w / SW));
          const sy = Math.min(h - 1, Math.floor(y * h / SH));
          const o4 = (sy * w + sx) * c;
          const a = data[o4 + 3] ?? 0;
          const k = (y * SW + x) * 4;
          for (let ch = 0; ch < 3; ch++) {
            const v = a > 0 ? (data[o4 + ch] ?? 0) : 0;
            img.data[k + ch] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, v), 1 / 2.2) * 255)));
          }
          img.data[k + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        return { w, h, c, isBits, url: alphaUrl, rgbUrl: cv.toDataURL('image/png') };
      }, dump);
      fs.writeFileSync(path.join(dir, `${prefix}_${dump}_alpha.png`),
        Buffer.from(String(dumpInfo.url).split(',')[1], 'base64'));
      if (dumpInfo.rgbUrl) fs.writeFileSync(path.join(dir, `${prefix}_${dump}_rgb.png`),
        Buffer.from(String(dumpInfo.rgbUrl).split(',')[1], 'base64'));
      delete dumpInfo.url;
      delete dumpInfo.rgbUrl;
    } catch (e) { dumpInfo = { dumpError: String(e).slice(0, 200) }; }
  }
  let wgsl = [];
  try { wgsl = await page.evaluate(() => globalThis.__wgsl || []); } catch { /* none */ }
  wgsl.forEach((code, i) => fs.writeFileSync(path.join(dir, `ws_${i}.txt`), code));
  console.log(JSON.stringify({
    prefix, query, loadS, gpu, backendActual: backend.actual, ...where, ...cpuSegs, ...dumpInfo, ...hprof, errCount: errs.length,
    errors: [...new Set(errs)].slice(0, 14),
    wgsl: wgsl.length, wgslSizes: wgsl.map((s) => s.length)
  }));
} catch (e) {
  console.log(JSON.stringify({
    prefix, query, fail: String(e).slice(0, 300), errors: [...new Set(errs)].slice(0, 14)
  }));
} finally {
  await browser.close();
}
process.exit(0);
