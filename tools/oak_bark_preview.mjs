/* oak_bark_preview.mjs - look at the baked oak bark TILE, not the render, in ~2 s.
 * Why: the 3060 round (tools/oak_lab_shots.sh) is ~1 min and answers "does the trunk read
 *   as oak"; it cannot say WHY it does not. This tool bakes the current config/barkOak.ts
 *   row in-process, prints the numbers the gate complains about (plate width, crack aspect,
 *   network continuity, the horizontal repeat line) and writes PNGs of the albedo tile, the
 *   raw height and the crack masks, so a value change is judged on the tile in seconds.
 * Usage: node --experimental-strip-types tools/oak_bark_preview.mjs [outDir] [size]
 *            [--set crack='[4.5,0.95,0.5,0.32]'] [--set stagger=9] ...
 *   writes <outDir>/tile.png, <outDir>/height.png, <outDir>/crack.png; prints metrics.
 * Read-only: it imports the baker and never writes into src/. Plain JS - strip-types only
 * strips the annotations of the IMPORTED .ts files, so no `!` assertions in here. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { PNG } = require('pngjs');
const root = resolve(import.meta.dirname, '..');
const outDir = process.argv[2] ?? '/var/tmp/strand/oak_bark';
const size = Number(process.argv[3] ?? 1024);
/* Sweep overrides: --set crack='[4.5,0.95,0.5,0.32]' --set stagger=9.
 * Sweep at 1024, the shipped size: `crack[0]` is a width IN TEXELS, so at 512 the cells
 * halve and every crack doubles - a 512 sweep measures a different bark. */
const overrides = {};
for (let i = 0; i < process.argv.length; i++) {
  if (process.argv[i] !== '--set') continue;
  const kv = process.argv[i + 1] ?? '';
  const eq = kv.indexOf('=');
  if (eq > 0) overrides[kv.slice(0, eq)] = JSON.parse(kv.slice(eq + 1));
}
mkdirSync(outDir, { recursive: true });

const { OAK_BAKED_BARK } = await import(`${root}/src/config/barkOak.ts`);
const { bakeBarkMaps, bakeCrackedHeight, lichenAt } = await import(`${root}/src/render/veg/barkBake.ts`);
const row = { ...OAK_BAKED_BARK, size, ...overrides };

const t0 = process.hrtime.bigint();
const m = bakeBarkMaps(row);
const bakeMs = Number(process.hrtime.bigint() - t0) / 1e6;
const h = bakeCrackedHeight(row);

/* Two cuts on the height field. DEEP = the near-black floor of a real furrow, ANY = any
 * groove at all. Continuity is a claim about the NETWORK, so it is measured at ANY; on
 * English oak the short horizontal links are shallow grooves by design, so a cut deep
 * enough to be black fragments the network by construction and says nothing. */
const CUT_DEEP = 0.45, CUT_ANY = 0.75;
const maskOf = (cut) => {
  const a = new Uint8Array(size * size);
  for (let i = 0; i < a.length; i++) a[i] = h[i] < cut ? 1 : 0;
  return a;
};
const deep = maskOf(CUT_DEEP), anyc = maskOf(CUT_ANY);
const count = (a) => a.reduce((n, v) => n + v, 0);

/** Largest 4-connected component on the wrap-around torus, as a share of the mask. A
 * continuous network (oak) scores ~1; round blotches score low - every blob is its own
 * component, which is exactly what the rejected cut measured. */
function largestComponent(mask) {
  const lab = new Int32Array(size * size).fill(-1);
  const stack = new Int32Array(size * size);
  let best = 0, comps = 0;
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || lab[s] >= 0) continue;
    comps++;
    const id = comps;
    let sp = 0, n = 0;
    stack[sp++] = s; lab[s] = id;
    while (sp > 0) {
      const i = stack[--sp]; n++;
      const x = i % size, y = (i - x) / size;
      const nb = [(x + 1) % size + y * size, (x - 1 + size) % size + y * size,
        x + ((y + 1) % size) * size, x + ((y - 1 + size) % size) * size];
      for (const j of nb) if (mask[j] && lab[j] < 0) { lab[j] = id; stack[sp++] = j; }
    }
    if (n > best) best = n;
  }
  return { share: best / (count(mask) || 1), comps };
}

/** Does the mask PERCOLATE: one component touching left AND right (a crack all the way
 * around the trunk) and top AND bottom (one all the way up it). */
function percolates(mask) {
  const lab = new Int32Array(size * size).fill(-1);
  const stack = new Int32Array(size * size);
  const left = new Set(), right = new Set(), top = new Set(), bottom = new Set();
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || lab[s] >= 0) continue;
    let sp = 0;
    stack[sp++] = s; lab[s] = s;
    while (sp > 0) {
      const i = stack[--sp];
      const x = i % size, y = (i - x) / size;
      if (x === 0) left.add(s);
      if (x === size - 1) right.add(s);
      if (y === 0) top.add(s);
      if (y === size - 1) bottom.add(s);
      const nb = [(x + 1) % size + y * size, (x - 1 + size) % size + y * size,
        x + ((y + 1) % size) * size, x + ((y - 1 + size) % size) * size];
      for (const j of nb) if (mask[j] && lab[j] < 0) { lab[j] = s; stack[sp++] = j; }
    }
  }
  const span = (a, b) => [...a].some((id) => b.has(id));
  return { u: span(left, right), v: span(top, bottom) };
}

/** Mean length of an unbroken run along each axis of a mask. The planner's 1:4..1:6 is a
 * claim about the CRACK mask: a crack running 5x longer vertically than sideways is a
 * furrow; one running equally both ways is the outline of a blotch. */
function runsOf(mask) {
  let vSum = 0, vN = 0, hSum = 0, hN = 0;
  for (let y = 0; y < size; y++) {
    let len = 0;
    for (let x = 0; x <= size; x++) {
      const on = x < size && mask[y * size + x];
      if (on) len++; else if (len > 0) { hSum += len; hN++; len = 0; }
    }
  }
  for (let x = 0; x < size; x++) {
    let len = 0;
    for (let y = 0; y <= size; y++) {
      const on = y < size && mask[y * size + x];
      if (on) len++; else if (len > 0) { vSum += len; vN++; len = 0; }
    }
  }
  const mv = vSum / (vN || 1), mh = hSum / (hN || 1);
  return { meanV: mv, meanH: mh, aspect: mv / (mh || 1) };
}

/** Share of crack pixels whose crack DIRECTION is within 30 degrees of vertical. A crack
 * runs along the tangent of the height field - perpendicular to its gradient - so it is
 * vertical when the gradient is horizontal: |dh/du| > sqrt(3) * |dh/dv|. */
function crackDirection(mask) {
  let v = 0, n = 0;
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const i = y * size + x;
      if (!mask[i]) continue;
      const gx = h[i + 1] - h[i - 1], gy = h[i + size] - h[i - size];
      if (Math.abs(gx) + Math.abs(gy) < 1e-4) continue;
      n++;
      if (Math.abs(gx) > Math.abs(gy) * 1.732) v++;
    }
  }
  return v / (n || 1);
}

/** The horizontal repeat line: crack fraction per row of the texture. Lattice rows whose
 * horizontal links line up across the trunk show as spiking rows; oak shows a flat
 * profile. Reported as the 99th-percentile row over the mean (1.0 flat, > 1.8 = a LINE). */
function spikes(mask) {
  const prof = (byRow) => {
    const a = new Float64Array(size);
    for (let k = 0; k < size; k++) {
      let c = 0;
      for (let t = 0; t < size; t++) c += mask[(byRow ? k : t) * size + (byRow ? t : k)];
      a[k] = c / size;
    }
    const mean = a.reduce((x, y) => x + y, 0) / size;
    const sorted = [...a].sort((x, y) => y - x);
    return sorted[Math.floor(size * 0.01)] / (mean || 1);
  };
  return { row: prof(true), col: prof(false) };
}

const luma = (i) => 0.2126 * m.albedo[i * 4] + 0.7152 * m.albedo[i * 4 + 1] + 0.0722 * m.albedo[i * 4 + 2];
let lumSum = 0, rSum = 0, gSum = 0, lcOn = 0;
const sortedLuma = Float64Array.from({ length: h.length }, (_, i) => luma(i)).sort();
for (let i = 0; i < h.length; i++) {
  lumSum += luma(i); rSum += m.albedo[i * 4]; gSum += m.albedo[i * 4 + 1];
  if (lichenAt(((i % size) + 0.5) / size, (Math.floor(i / size) + 0.5) / size, row) > 0.5) lcOn++;
}
const pct = (p) => sortedLuma[Math.floor(h.length * p)];

const comp = largestComponent(anyc), deepComp = largestComponent(deep);
const perc = percolates(anyc);
const runAny = runsOf(anyc), runDeep = runsOf(deep);
const sp = spikes(anyc);
const plateCm = (Math.PI * 1.09 / row.crack[0]) * 100; // the plate IS the gap between deep cracks

const png = (name, rgb) => {
  const p = new PNG({ width: size, height: size });
  p.data.set(rgb);
  writeFileSync(`${outDir}/${name}`, PNG.sync.write(p));
};
png('tile.png', new Uint8Array(m.albedo));
const hg = new Uint8Array(size * size * 4);
const cg = new Uint8Array(size * size * 4);
for (let i = 0; i < h.length; i++) {
  const b = Math.round(Math.min(1, Math.max(0, h[i])) * 255);
  hg[i * 4] = hg[i * 4 + 1] = hg[i * 4 + 2] = b; hg[i * 4 + 3] = 255;
  const c = deep[i] ? 255 : anyc[i] ? 128 : 0;
  cg[i * 4] = cg[i * 4 + 1] = cg[i * 4 + 2] = c; cg[i * 4 + 3] = 255;
}
png('height.png', hg);
png('crack.png', cg);

console.log(`bake ${size}^2 ${bakeMs.toFixed(0)} ms  plates ${row.plates}  fine ${row.crackFine}  meander ${row.meander}  crack ${row.crack}`);
console.log(`plate ${plateCm.toFixed(1)} cm wide (ref 3-8)`);
console.log(`crack ANY  runs v ${runAny.meanV.toFixed(1)} x h ${runAny.meanH.toFixed(1)} -> aspect ${runAny.aspect.toFixed(2)} (target 4-6)  within 30deg of vertical ${(crackDirection(anyc) * 100).toFixed(0)} %`);
console.log(`crack DEEP runs v ${runDeep.meanV.toFixed(1)} x h ${runDeep.meanH.toFixed(1)} -> aspect ${runDeep.aspect.toFixed(2)}`);
console.log(`network ANY  ${(100 * count(anyc) / h.length).toFixed(1)} % of the tile, largest ${(100 * comp.share).toFixed(1)} % (${comp.comps} comps), percolates around ${perc.u} along ${perc.v}`);
console.log(`dark DEEP  ${(100 * count(deep) / h.length).toFixed(1)} % of the tile, largest ${(100 * deepComp.share).toFixed(1)} %   row spike ${sp.row.toFixed(2)} (flat 1.0)  col spike ${sp.col.toFixed(2)}`);
console.log(`tile luma mean ${(lumSum / h.length).toFixed(1)} p10 ${pct(0.1).toFixed(0)} p50 ${pct(0.5).toFixed(0)} p90 ${pct(0.9).toFixed(0)}  G/R ${(gSum / rSum).toFixed(3)}   lichen ${(100 * lcOn / h.length).toFixed(1)} %`);
