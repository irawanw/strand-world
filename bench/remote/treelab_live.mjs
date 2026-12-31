/* treelab_live.mjs - OAK3-N14: prove the live sliders change the tree from ONE build.
 * Opens treelab ONCE, drives window.__LAB.setDensity/Width/Size/Day, captures a 5-frame strip
 * per slider, and logs buildCount + kept leaves + GPU ms for every frame. No navigation, so a
 * buildCount that stays 1 proves the panel needed no rebuild. Runs on the 3060 via treelab_live.sh. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openTreelab, finishTreelab } from './lib/treelab.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2];
const extra = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : '';
const W = 1600, H = 900;
fs.mkdirSync(out, { recursive: true });
const { site, browser, page, errors, tick } = await openTreelab({ root: here, extra, w: W, h: H });
const boot = await page.evaluate(() => globalThis.window.__LAB.info());
console.log('info', JSON.stringify(boot));
console.log(`boot stageReady ${boot.stageReadyMs} ms  heap ${boot.heapMB} MB`);

const strips = {
  density: [0.3, 0.7, 1, 1.5, 2],
  leafDensity: [0.3, 0.7, 1, 1.5, 2], // close-up: cover change is obvious here
  width: [0.5, 0.58, 0.66, 0.74, 0.8], // blade widthRatio; the hook takes ratio/0.66
  size: [6, 12, 18, 25, 30],
  day: [20, 100, 200, 290, 350],
  backfill: [0, 1], // OAK3-N13 H2 A/B in the SAME page (0 = off, 1 = on)
};
await page.evaluate(() => globalThis.window.__LAB.setView('full'));
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';
for (const [name, values] of Object.entries(strips)) {
  if (only && name !== only) continue;
  await page.evaluate((v) => globalThis.window.__LAB.setView(v), name === 'leafDensity' ? 'crown' : 'full');
  if (name === 'backfill') { // reset to summer medium so the A/B is a fair dense-crown comparison
    await page.evaluate(() => { globalThis.window.__LAB.setDay(200); globalThis.window.__LAB.setSize(12); });
    await tick();
  }
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    const setter = { width: 'setWidth', size: 'setSize', day: 'setDay',
      density: 'setDensity', leafDensity: 'setDensity', backfill: 'setBackfill', lod: 'setLod' }[name];
    const arg = name === 'width' ? v / 0.66 : name === 'backfill' ? v === 1 : v;
    await page.evaluate(([fn, x]) => globalThis.window.__LAB[fn](x), [setter, arg]);
    await tick();
    await new Promise((r) => setTimeout(r, name === 'backfill' ? 700 : name === 'lod' ? 2500 : 120));
    const info = await page.evaluate(() => globalThis.window.__LAB.info());
    await page.evaluate(() => globalThis.window.__LAB.gpuReset());
    await page.evaluate(() => new Promise((res) => {
      let n = 0; const step = () => { if (++n < 12) requestAnimationFrame(step); else res(); };
      requestAnimationFrame(step);
    }));
    const g = await page.evaluate(() => globalThis.window.__LAB.gpuStats());
    fs.writeFileSync(path.join(out, `${name}_${i}.png`), await page.screenshot({ type: 'png' }));
    console.log(`strip ${name} ${i} value ${v} buildCount ${info.live.buildCount} kept ${info.live.keptLeaves} scale ${info.live.sizeScale} gpu ${g.gpuMs.toFixed(2)} ms tris ${g.tris}`);
  }
}
if (process.argv.includes('--fade')) {
  const manual = process.argv.includes('--manual');
  await page.evaluate(() => { globalThis.window.__LAB.setView('full'); globalThis.window.__LAB.setLod('0'); });
  if (manual) await page.evaluate(() => { for (let i = 0; i < 130; i++) globalThis.window.__LAB.step(1 / 60); });
  else await new Promise((r) => setTimeout(r, 2500));
  await page.evaluate(() => globalThis.window.__LAB.setLod('1'));
  const frames = manual ? 120 : 11;
  for (let f = 0; f < frames; f++) {
    if (manual) await page.evaluate(() => globalThis.window.__LAB.step(1 / 60));
    else await tick();
    const info = await page.evaluate(() => globalThis.window.__LAB.info());
    const g = await page.evaluate(() => globalThis.window.__LAB.gpuStats());
    const vis = await page.evaluate(() => globalThis.window.__LAB.lodVisible());
    fs.writeFileSync(path.join(out, `fade_${f}.png`), await page.screenshot({ type: 'png' }));
    console.log(`fade frame ${f} weights=${JSON.stringify(info.lodDecider.weights)} vis=${JSON.stringify(vis)} tris=${g.tris}`);
    if (!manual) await new Promise((r) => setTimeout(r, 250));
  }
}
if (process.argv.includes('--slowstrip')) {
  // 1/60 s manual-clock strip around the 27 m edge to see if a clump shrinks over 2 s or vanishes.
  await page.evaluate(() => { globalThis.window.__LAB.setView('full'); globalThis.window.__LAB.setLod('auto'); });
  for (let f = 0; f < 40; f++) {
    const d = 32 - f * (1.4 / 60); // walk 1.4 m/s, 32 -> 27.1 m
    await page.evaluate((z) => { globalThis.window.__LAB.setCamera(0, 1.7, z); globalThis.window.__LAB.step(1 / 60); }, -d);
    if (f % 4 === 0) fs.writeFileSync(path.join(out, `slow_${f}.png`), await page.screenshot({ type: 'png' }));
  }
  console.log('slow strip written (10 pngs, every 4th of 40 frames)');
}
if (process.argv.includes('--edges')) {
  // 8-frame strips 0.25 s apart across the 27 m and 370 m edges, fly path, auto only.
  await page.evaluate(() => { globalThis.window.__LAB.setView('full'); globalThis.window.__LAB.setLod('auto'); });
  for (const edge of [27, 370]) {
    for (let k = 0; k < 8; k++) {
      const d = edge + (3.5 - k) * 5; // 5 m steps around the edge
      await page.evaluate(([y, z]) => { globalThis.window.__LAB.setCamera(0, y, z); globalThis.window.__LAB.step(0.25); }, [1.7, -d]);
      fs.writeFileSync(path.join(out, `edge${edge}_${k}.png`), await page.screenshot({ type: 'png' }));
    }
    console.log(`edge ${edge} strip written (8 frames)`);
  }
}
if (process.argv.includes('--nopopfull')) {
  // L4c full-length: per-frame DOWN-SAMPLED luma read in-page (no PNG per frame).
  await page.evaluate(() => globalThis.window.__LAB.setView('full'));
  const routes = process.argv.includes('--fly')
    ? [{ name: 'fly', from: 1000, to: 100, speed: 20, y: 60 }]
    : [{ name: 'walk', from: 30, to: 3, speed: 1.4, y: 1.7 }];
  for (const r of routes) {
    const frames = Math.min(1200, Math.ceil((r.from - r.to) / r.speed * 60));
    const at = (f) => r.from - f * r.speed / 60;
    const series = { auto: [], locked: [] };
    const readLuma = async (y, z) => page.evaluate(([yy, zz]) => {
      globalThis.window.__LAB.setCamera(0, yy, zz); globalThis.window.__LAB.step(1 / 60);
      const c = document.querySelector('canvas');
      if (!c) return new Array(160 * 90).fill(0);
      const o = document.createElement('canvas'); o.width = 160; o.height = 90;
      const x = o.getContext('2d'); x.drawImage(c, 0, 0, 160, 90);
      const d = x.getImageData(0, 0, 160, 90).data, out = new Array(160 * 90);
      for (let i = 0; i < out.length; i++) out[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
      return out;
    }, [y, z]);
    // Run A: auto, and RECORD the level chosen at each frame.
    await page.evaluate(() => globalThis.window.__LAB.setLod('auto'));
    const levels = [];
    for (let f = 0; f < frames; f++) {
      series.auto.push(await readLuma(r.y, -at(f)));
      levels.push(await page.evaluate(() => globalThis.window.__LAB.info().lodDecider.level));
    }
    // Run B: pin to EXACTLY auto's level at each frame, so the only difference is the fade.
    for (let f = 0; f < frames; f++) {
      await page.evaluate((l) => globalThis.window.__LAB.setLod(String(l)), levels[f]);
      series.locked.push(await readLuma(r.y, -at(f)));
    }
    // 3px blur at 160x90 ~ 1.5px at 1600x900; compute D(t)=B-A then |dD|.
    const W = 160, H = 90;
    const blur = (a) => { const o = new Array(a.length); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let s = 0, n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy, xx = x + dx; if (yy < 0 || yy >= H || xx < 0 || xx >= W) continue; s += a[yy * W + xx]; n++; }
      o[y * W + x] = s / n; } return o; };
    let prev = null, worst = { pct: 0, frame: 0, edge: '' };
    for (let f = 0; f < frames; f++) {
      const A = blur(series.auto[f]), B = blur(series.locked[f]), D = new Array(A.length);
      for (let i = 0; i < A.length; i++) D[i] = B[i] - A[i];
      if (prev) {
        let changed = 0, total = 0;
        for (let y = 30; y < 75; y++) for (let x = 60; x < 100; x++) { const i = y * W + x;
          if (Math.abs(D[i] - prev[i]) > 8) changed++; total++; }
        const pct = changed / total * 100;
        if (pct > worst.pct) worst = { pct, frame: f, edge: `d=${at(f).toFixed(1)}m` };
      }
      prev = D;
    }
    console.log(`${r.name} ${frames} frames max |dD| >8 luma = ${worst.pct.toFixed(3)}% at frame ${worst.frame} (${worst.edge})`);
  }
}
if (process.argv.includes('--nopop')) {
  // L4c: two runs of the SAME path with the manual clock. A = auto LOD; B = locked tier.
  // Per frame, compare the blurred luma of consecutive frames; parallax cancels because
  // both runs share the camera at each frame. Measure the frame-to-frame CHANGE of the diff.
  await page.evaluate(() => globalThis.window.__LAB.setView('full'));
  // Short path centred on the LOD1->0 edge (~9 m) so per-frame diff is tractable.
  const route = process.argv.includes('--fly') ? [95, 85, 20, 60] : [11, 8, 1.4, 1.7];
  const [from, to, speed, eyeY] = route;
  const frames = Math.min(90, Math.ceil((from - to) / speed * 60));
  const at = (f) => from - f * speed / 60;
  const shotBuf = [];
  for (const mode of ['auto', 'locked']) {
    await page.evaluate((m) => { globalThis.window.__LAB.setLod(m); globalThis.window.__LAB.step(1 / 60); }, mode);
    for (let f = 0; f < frames; f++) {
      await page.evaluate(([y, z]) => { globalThis.window.__LAB.setCamera(0, y, z); globalThis.window.__LAB.step(1 / 60); }, [eyeY, -at(f)]);
      const buf = await page.screenshot({ type: 'png' });
      shotBuf.push({ mode, f, buf });
    }
  }
  fs.writeFileSync(path.join(out, 'nopop_manifest.json'), JSON.stringify(shotBuf.map((s) => `${s.mode}_${s.f}`)));
  for (const s of shotBuf) fs.writeFileSync(path.join(out, `${s.mode}_${s.f}.png`), s.buf);
  console.log(`nopop frames per run ${frames}, paths written for blur-diff analysis`);
}
if (process.argv.includes('--walk') || process.argv.includes('--paths')) {
  await page.evaluate(() => { globalThis.window.__LAB.setView('full'); globalThis.window.__LAB.setLod('auto'); });
  const specs = process.argv.includes('--paths') ? [
    { name: 'walk', speed: 1.4, from: 30, to: 3, y: 1.7 },
    { name: 'run', speed: 5, from: 300, to: 60, y: 1.7 },
    { name: 'fly', speed: 20, from: 1000, to: 100, y: 60 },
  ] : [{ name: 'walk', speed: 60, from: 5, to: 605, y: 1.7 }];
  for (const sp of specs) {
    const frames = Math.min(1600, Math.ceil((sp.from - sp.to) / sp.speed * 60));
    const at = (f) => sp.from - f * sp.speed / 60;
    let prev = -1; const changes = [];
    for (let f = 0; f < frames; f++) {
      await page.evaluate(([y, z]) => { globalThis.window.__LAB.setCamera(0, y, z); globalThis.window.__LAB.step(1 / 60); }, [sp.y, -at(f)]);
      const lvl = await page.evaluate(() => globalThis.window.__LAB.info().lodDecider.level);
      if (prev < 0) prev = lvl; // first frame seeds the state, not a change
      else if (lvl !== prev) { changes.push([f, lvl]); prev = lvl; }
    }
    console.log(`${sp.name} ${sp.speed}m/s ${sp.from}->${sp.to}m level changes`, JSON.stringify(changes));
    // 10-frame strip around the first switch, replayed from 5 frames before it.
    if (changes.length) {
      const sw = changes[0][0];
      for (let k = -5; k < 5; k++) {
        const f = sw + k; if (f < 0 || f >= frames) continue;
        await page.evaluate(([y, z]) => { globalThis.window.__LAB.setCamera(0, y, z); globalThis.window.__LAB.step(1 / 60); }, [sp.y, -at(f)]);
        fs.writeFileSync(path.join(out, `${sp.name}_strip_${k + 5}.png`), await page.screenshot({ type: 'png' }));
      }
      console.log(`${sp.name} strip written (10 frames around frame ${sw})`);
    }
  }
}
if (process.argv.includes('--l7')) {
  // L7a gates, replaying the user's actions under the manual clock (1/60 s).
  await page.evaluate(() => { globalThis.window.__LAB.setView('full'); globalThis.window.__LAB.setLod('auto'); globalThis.window.__LAB.setSize(12); for (let i = 0; i < 180; i++) globalThis.window.__LAB.step(1 / 60); });
  const stepAt = (x, y, z) => page.evaluate(([xx, yy, zz]) => {
    globalThis.window.__LAB.setCamera(xx, yy, zz); globalThis.window.__LAB.step(1 / 60);
  }, [x, y, z]);
  const vol = () => page.evaluate(() => globalThis.window.__LAB.info().volume);
  // Gate 1: orbit 360 deg at 5/12/30 m (30 deg/s). f is distance-only -> lambda must not move.
  for (const R of [5, 12, 30]) {
    const lam0 = (await vol()).lambda; let drift = 0;
    for (let f = 0; f <= 240; f++) {
      const a = f * (90 / 60) * Math.PI / 180;
      await stepAt(Math.cos(a) * R, 1.7, Math.sin(a) * R);
      drift = Math.max(drift, Math.abs((await vol()).lambda - lam0));
    }
    console.log(`orbit R=${R}: lambda drift ${drift.toFixed(6)} (gate 0), vol=${JSON.stringify(await vol())}`);
    for (let k = 0; k < 12; k++) {
      const a = k * 30 * Math.PI / 180;
      await stepAt(Math.cos(a) * R, 1.7, Math.sin(a) * R);
      fs.writeFileSync(path.join(out, `orbit${R}_${k}.png`), await page.screenshot({ type: 'png' }));
    }
  }
  // Gate 2: scroll zoom 1000 -> 5 m in 2 s and back. Tree-mask area from a downsampled canvas.
  const grab = () => page.evaluate(() => {
    const c = document.querySelector('canvas'); const o = document.createElement('canvas');
    o.width = 160; o.height = 90; const x = o.getContext('2d'); x.drawImage(c, 0, 0, 160, 90);
    return Array.from(x.getImageData(0, 0, 160, 90).data);
  });
  const mask = async () => {
    const on = await grab();
    await page.evaluate(() => { globalThis.window.__LAB.setTreeVisible(false); globalThis.window.__LAB.step(1 / 60); });
    const off = await grab();
    await page.evaluate(() => { globalThis.window.__LAB.setTreeVisible(true); globalThis.window.__LAB.step(1 / 60); });
    let n = 0;
    for (let i = 0; i < on.length; i += 4) {
      if (Math.abs(on[i] - off[i]) + Math.abs(on[i + 1] - off[i + 1]) + Math.abs(on[i + 2] - off[i + 2]) > 24) n++;
    }
    return n;
  };
  let prevN = 0, prevD = 0, worstJump = 0, areas = [];
  for (let pass = 0; pass < 2; pass++) {
    for (let f = 0; f <= 60; f++) {
      const d = pass === 0 ? 1000 - f * (995 / 60) : 5 + f * (995 / 60);
      await stepAt(0, 1.7, -d);
      const n = await mask();
      if (prevD) { const jump = Math.abs(n - prevN) / Math.max(1, prevN); worstJump = Math.max(worstJump, jump); }
      areas.push([+d.toFixed(1), n]); prevN = n; prevD = d;
      if (f % 6 === 0 && pass === 0) fs.writeFileSync(path.join(out, `zoom_${f}.png`), await page.screenshot({ type: 'png' }));
    }
  }
  console.log(`zoom: max frame-to-frame mask jump ${(worstJump * 100).toFixed(2)}% (gate <=1%), samples ${JSON.stringify(areas.filter((_, i) => i % 20 === 0))}`);
  // Gate 3/4: size slider + volume bbox at 30/90/200/500/1000 m.
  for (const [label, h] of [['small', 6], ['medium', 12], ['big', 22], ['verybig', 30]]) {
    await page.evaluate((hh) => globalThis.window.__LAB.setSize(hh), h);
    await stepAt(0, 1.7, -90);
    fs.writeFileSync(path.join(out, `size_${label}.png`), await page.screenshot({ type: 'png' }));
    console.log(`size ${label}: vol=${JSON.stringify(await vol())}`);
  }
  await page.evaluate(() => globalThis.window.__LAB.setSize(12));
  for (const d of [30, 90, 200, 500, 1000]) {
    await stepAt(0, 1.7, -d);
    fs.writeFileSync(path.join(out, `dist_${d}.png`), await page.screenshot({ type: 'png' }));
    console.log(`dist ${d}: mask=${await mask()} vol=${JSON.stringify(await vol())}`);
  }
}
/* L7a review 2 items C/D/E/F, one page, manual clock. Every measurement takes the crown
 * silhouette from a leaves-on minus leaves-off difference of the real canvas, so it is the
 * pixels the user sees and not a CPU estimate. `frac` normalises the leaf pixels by the
 * crown bbox area, which removes the camera scale; `iou` is against the lambda = 0 reference
 * silhouette (item F wants >= 0.9). */
const GW = 800, GH = 450; // grab size: crown ~400 px tall -> enough samples for a 0.5 % gate
const covMeasure = (store) => page.evaluate(([ww, hh, keep]) => {
  const L = globalThis.window.__LAB, c = document.querySelector('canvas');
  const grab = () => { const o = document.createElement('canvas'); o.width = ww; o.height = hh;
    const x = o.getContext('2d', { willReadFrequently: true }); x.drawImage(c, 0, 0, ww, hh); return x.getImageData(0, 0, ww, hh).data; };
  // Review 3: the page has no preserveDrawingBuffer, so each grab must happen in the SAME task
  // as its own step() - otherwise the WebGL canvas hands back an empty image and every mask is 0.
  L.step(1 / 60); const on = grab();
  L.setLeaves(false); L.step(1 / 60); const off = grab(); L.setLeaves(true); L.step(1 / 60);
  let n = 0, x0 = ww, y0 = hh, x1 = -1, y1 = -1, sr = 0, sg = 0, sb = 0;
  const mask = new Uint8Array(ww * hh);
  for (let y = 0; y < hh; y++) for (let x = 0; x < ww; x++) {
    const i = (y * ww + x) * 4, p = y * ww + x;
    const dd = Math.abs(on[i] - off[i]) + Math.abs(on[i + 1] - off[i + 1]) + Math.abs(on[i + 2] - off[i + 2]);
    if (dd <= 18) continue;
    mask[p] = 1; n++; sr += on[i]; sg += on[i + 1]; sb += on[i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  let iou = null;
  if (keep) globalThis.__REF = mask;
  else if (globalThis.__REF) {
    let inter = 0, uni = 0;
    for (let i = 0; i < mask.length; i++) { if (mask[i] || globalThis.__REF[i]) uni++; if (mask[i] && globalThis.__REF[i]) inter++; }
    iou = inter / Math.max(1, uni);
  }
  let meanOn = 0, nzOn = 0;
  for (let i = 0; i < on.length; i += 4) { meanOn += on[i] + on[i + 1] + on[i + 2]; if (on[i] || on[i + 1] || on[i + 2]) nzOn++; }
  meanOn /= (on.length / 4) * 3; const bw = Math.max(1, x1 - x0 + 1), bh = Math.max(1, y1 - y0 + 1);
  return { n, bw, bh, frac: n / (bw * bh), rgb: n ? [sr / n, sg / n, sb / n] : [0, 0, 0], iou, dbg: { meanOn: +meanOn.toFixed(1), nzOn, canvas: [c.width, c.height] } };
}, [GW, GH, !!store]);
const pct = (a, b) => (b ? `${(((a - b) / b) * 100).toFixed(1)}%` : 'n/a');

if (process.argv.includes('--cov') || process.argv.includes('--force') || process.argv.includes('--zoom') || process.argv.includes('--season')) {
  await page.evaluate(() => { globalThis.window.__LAB.setView('full'); globalThis.window.__LAB.setLod('auto');
    globalThis.window.__LAB.setLambda(null); globalThis.window.__LAB.setSize(12);
    for (let i = 0; i < 180; i++) globalThis.window.__LAB.step(1 / 60); });
  const box = await page.evaluate(() => globalThis.window.__LAB.crownBox());
  console.log(`crown box ${JSON.stringify(box)}`);
  await page.evaluate(() => globalThis.window.__LAB.hideUi());
  // Review 3: aim at the crown bbox centre and set fov = 2*atan(0.6*h/d) (crown ~= 83% of frame).
  const aim = (d) => page.evaluate(([dd, b]) => {
    const L = globalThis.window.__LAB;
    L.setCamera(b.cx, b.cy, b.cz - dd, b.cx, b.cy, b.cz);
    L.setFov(2 * Math.atan((0.6 * b.h) / dd) * 180 / Math.PI);
    L.step(1 / 60);
  }, [d, box]);
  const need = (m, where) => { console.log(`need ${where} -> ${JSON.stringify(m)}`); if (!(m.frac > 0.15)) { throw new Error(`GATE ABORT: ${where} crown not framed (frac ${m.frac})`); } };
  const volInfo = async () => (await page.evaluate(() => globalThis.window.__LAB.info())).volume;

  if (process.argv.includes('--cov')) {
    const rows = [];
    for (const d of [30, 60, 90, 150, 200, 300, 500, 700, 1000]) {
      await aim(d);
      await page.evaluate(() => globalThis.window.__LAB.setLambda(0));
      await aim(d); const ref = await covMeasure(true); need(ref, `cov d=${d} ref`); // lambda 0 == ?lodv=off
      fs.writeFileSync(path.join(out, `cov_ref_${d}.png`), await page.screenshot({ type: 'png' }));
      await page.evaluate(() => globalThis.window.__LAB.setLambda(null));
      await aim(d); const lod = await covMeasure(false); need(lod, `cov d=${d} lod`);
      fs.writeFileSync(path.join(out, `cov_lod_${d}.png`), await page.screenshot({ type: 'png' }));
      const lv = await volInfo() ?? {};
      const g = lv.growth ? lv.growth[Math.min(lv.growth.length - 1, Math.max(0, Math.floor(lv.lambda ?? 0)))] : 1;
      rows.push([d, lv.lambda ?? 0, lv.count ?? 0, g, ref.frac.toFixed(4), lod.frac.toFixed(4), pct(lod.frac, ref.frac), JSON.stringify(ref.rgb.map((v) => +v.toFixed(0))), JSON.stringify(lod.rgb.map((v) => +v.toFixed(0))), lod.iou !== null ? lod.iou.toFixed(3) : 'n/a', JSON.stringify(lv.growth ?? [])]);
      console.log(`cov d=${d} lambda=${lv?.lambda} count=${lv?.count} growth=${g} ref=${ref.frac.toFixed(4)} lod=${lod.frac.toFixed(4)} ratio=${pct(lod.frac, ref.frac)} rgbRef=${JSON.stringify(ref.rgb.map((v) => +v.toFixed(0)))} rgbLod=${JSON.stringify(lod.rgb.map((v) => +v.toFixed(0)))} iou=${lod.iou !== null ? lod.iou.toFixed(3) : 'n/a'} floor=${lv.floor}`);
    }
    console.log('TABLE d | lambda | count | growth | refFrac | lodFrac | ratio | refRGB | lodRGB | iou | growth[]');
    for (const r of rows) console.log('ROW ' + r.join(' | '));
  }
  if (process.argv.includes('--zoom')) {
    // Item D: 1000 m -> 5 m over 10 s under the manual clock, telephoto so the camera scale is gone.
    const FR = 600;
    let prev = null, worst = 0, worstAt = 0;
    for (let f = 0; f <= FR; f++) {
      const d = 1000 - (f / FR) * 995;
      await aim(Math.max(5, d));
      const m = await covMeasure(false);
      if (prev !== null) { const dj = Math.abs(m.frac - prev); if (dj > worst) { worst = dj; worstAt = +d.toFixed(1); } }
      prev = m.frac;
      if (f % 100 === 0) fs.writeFileSync(path.join(out, `zoom_${Math.round(d)}.png`), await page.screenshot({ type: 'png' }));
      if (f === 0) need(m, 'zoom start');
      if (f % 50 === 0) console.log(`zoom d=${d.toFixed(1)} frac=${m.frac.toFixed(4)} n=${m.n} level=${JSON.stringify((await volInfo())?.lambda ?? null)}`);
    }
    console.log(`zoom: max |delta frac| per frame ${(worst * 100).toFixed(2)}% at d=${worstAt} m (gate <= 0.5%)`);
  }
  if (process.argv.includes('--force')) {
    // Item F (USER's own test): the LOD dropdown forces lambda at 12 m, front + 45 deg side.
    // Every size change moves the camera (sizeLive eases the refit) and moves the crown box, so
    // settle the ease and RE-FRAME from a fresh crownBox before each pair - otherwise the two
    // masks are two different framings and every IoU is meaningless.
    await page.evaluate(() => globalThis.window.__LAB.hideUi());
    const settle = (k) => page.evaluate((n) => { for (let i = 0; i < n; i++) globalThis.window.__LAB.step(1 / 60); }, k);
    const setLam = (f) => page.evaluate((x) => globalThis.window.__LAB.setLambda(x), f);
    const frameAt = async (d, deg) => {
      const b = await page.evaluate(() => globalThis.window.__LAB.crownBox());
      await page.evaluate(([dd, a, bb]) => { const L = globalThis.window.__LAB; L.setCamera(bb.cx + Math.sin(a) * dd, bb.cy, bb.cz - Math.cos(a) * dd, bb.cx, bb.cy, bb.cz); L.setFov(2 * Math.atan((0.9 * bb.h) / dd) * 180 / Math.PI); L.step(1 / 60); }, [d, (deg * Math.PI) / 180, b]);
      return b;
    };
    for (const [deg, tag] of [[0, 'front'], [45, 'side45']]) {
      await page.evaluate(() => { globalThis.window.__LAB.setSize(12); globalThis.window.__LAB.setLambda(null); });
      await settle(240);
      const b0 = await frameAt(12, deg);
      await setLam(0); await frameAt(12, deg);
      const ref = await covMeasure(true); need(ref, `force ${tag} ref`);
      const rows = [];
      for (let lvl = 0; lvl <= 3; lvl++) {
        await setLam(lvl / 3); await frameAt(12, deg);
        const m = await covMeasure(false); need(m, `force ${tag} lod=${lvl}`);
        fs.writeFileSync(path.join(out, `force_${tag}_${lvl}.png`), await page.screenshot({ type: 'png' }));
        rows.push([lvl, (lvl / 3).toFixed(2), m.iou?.toFixed(3), pct(m.frac, ref.frac), pct(Math.max(...m.rgb), Math.max(...ref.rgb)), `${m.n}/${ref.n}`]);
        console.log(`force ${tag} lod=${lvl} lambda=${(lvl / 3).toFixed(2)} iou=${m.iou?.toFixed(3)} fracDelta=${pct(m.frac, ref.frac)} rgb=${pct(Math.max(...m.rgb), Math.max(...ref.rgb))} n=${m.n}/${ref.n} crownH=${b0.h.toFixed(1)}`);
      }
      await setLam(0); await frameAt(12, deg);
      fs.writeFileSync(path.join(out, `force_${tag}_ref.png`), await page.screenshot({ type: 'png' }));
      console.log(`FORCE-TABLE ${tag} lod | lambda | iou | fracDelta | rgbDelta | n/nRef`);
      for (const r of rows) console.log(`FROW ${tag} ` + r.join(' | '));
      for (const h of [6, 12, 22, 30]) {
        await page.evaluate((hh) => globalThis.window.__LAB.setSize(hh), h);
        await settle(240);
        const bh = await frameAt(12, deg);
        await setLam(0); await frameAt(12, deg);
        const r2 = await covMeasure(true);
        await setLam(1); await frameAt(12, deg);
        const m2 = await covMeasure(false);
        fs.writeFileSync(path.join(out, `force_floor_${tag}_${h}.png`), await page.screenshot({ type: 'png' }));
        console.log(`force ${tag} size=${h}m floor crownH=${bh.h.toFixed(1)} iou=${m2.iou?.toFixed(3)} fracDelta=${pct(m2.frac, r2.frac)} rgb=${pct(Math.max(...m2.rgb), Math.max(...r2.rgb))} n=${m2.n}/${r2.n}`);
      }
      await page.evaluate(() => globalThis.window.__LAB.setSize(12));
      await settle(120);
    }
    await setLam(null);
  }
  if (process.argv.includes('--season')) {
    // Item B gate: autumn must NOT turn leaves in Morton level order (iData.w is turn rank again).
    for (const [name, doy] of [['summer', 200], ['autumn', 290], ['leafless', 20]]) {
      await page.evaluate((dd) => { globalThis.window.__LAB.setDay(dd); globalThis.window.__LAB.setFov(35); globalThis.window.__LAB.setCamera(0, 6, -30); globalThis.window.__LAB.setLambda(null); for (let i = 0; i < 30; i++) globalThis.window.__LAB.step(1 / 60); }, doy);
      fs.writeFileSync(path.join(out, `season_${name}.png`), await page.screenshot({ type: 'png' }));
      console.log(`season ${name} doy=${doy} ${JSON.stringify((await covMeasure(false)).rgb)}`);
    }
  }
}
if (process.argv.includes('--probe')) {
  const box2 = await page.evaluate(() => globalThis.window.__LAB.crownBox());
  await page.evaluate((b) => { const L = globalThis.window.__LAB; L.setCamera(b.cx, b.cy, b.cz - 30, b.cx, b.cy, b.cz); L.setFov(2 * Math.atan((0.6 * b.h) / 30) * 180 / Math.PI); for (let i = 0; i < 60; i++) L.step(1 / 60); }, box2);
  console.log('tris ' + JSON.stringify(await page.evaluate(() => globalThis.window.__LAB.partTris())));
  console.log('lodVisible ' + JSON.stringify(await page.evaluate(() => globalThis.window.__LAB.lodVisible())));
  console.log('volume ' + JSON.stringify(await page.evaluate(() => globalThis.window.__LAB.info().volume)));
  const shot = async (tag) => { const b = await page.screenshot({ type: 'png' }); fs.writeFileSync(path.join(out, `probe_${tag}.png`), b); };
  await shot('all');
  await page.evaluate(() => { globalThis.window.__LAB.setLeaves(false); globalThis.window.__LAB.step(1 / 60); });
  await shot('noleaves');
  await page.evaluate(() => { globalThis.window.__LAB.setLeaves(true); globalThis.window.__LAB.step(1 / 60); });
  await page.evaluate(() => { globalThis.window.__LAB.setTreeVisible(false); globalThis.window.__LAB.step(1 / 60); });
  await shot('notree');
  console.log('done probe');
}
const progs = await page.evaluate(() => globalThis.window.__LAB.programs());
console.log(`programs ${progs.total}, link-failed ${progs.failed}`);
console.log(`console errors ${errors.length}`);
process.exitCode = await finishTreelab(site, browser, errors, progs);
