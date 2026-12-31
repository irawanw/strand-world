#!/usr/bin/env node
/* check_variant_hue.mjs - which ground scans are a
 * different COLOUR than the layer they vary.
 *
 * Why: the texture array holds one base scan plus 1-2 variant scans per rule layer, and
 * lib/ground.glsl lets each hex cell pick one. The shader pulls every variant onto its
 * base's mean and saturation (uMatVarGain/uMatVarBias), but that pivot can only move a
 * scan so far before it goes black or blows out, so a scan whose MEAN HUE sits far from
 * its base still reads as a coloured blob. The agreed rule: more than HUE_MAX_DEG
 * away is not a variant of that ground, it is another ground - drop it from
 * src/config/materialVariants.ts.
 *
 * Input: assets/raw/manifest.json (the slice list) and assets/raw/<slice>/color.png -
 * the same files tools/pack_materials.mjs packs, before its mean-preserving low-frequency
 * pinch, so this is the hue the shader sees.
 * Each line also shows the PIVOT the shader will apply: the per-channel gain (with
 * `(clamped)` when the scan wanted more than VARIANT_GAIN_LO/HI allows), `sat` = the
 * saturation ratio that gain leaves (1 = matched), and `pin` = the share of sampled texels
 * a negative bias crushes to black. A scan whose gain needs clamping hard, or whose pin is
 * a visible share of the photo, is a scan the pivot cannot dress as its base: drop it.
 * CAVEAT: gain, sat and pin are computed on sRGB bytes, the shader pivots in linear light,
 * so read them as indicative; the HUE column is the gate.
 * Output: one line per variant, worst first, and exit 1 when any is over the limit.
 * How to change safely: run it after editing the variant table, before
 * `node tools/pack_materials.mjs`. It reads the variant table and the shader's gain band
 * out of src/config/materialVariants.ts, plus the shared ColourStats accumulator
 * from src/world/materials/colourStats.ts (Node imports the .ts directly). */
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { ColourStats } from '../src/world/materials/colourStats.ts';

const ROOT = process.cwd();
const RAW = path.join(ROOT, 'assets', 'raw');
const HUE_MAX_DEG = 20;

/** sRGB 0..255 -> HSV hue in degrees (the number a person means by "that is lilac"). */
function hueDeg(r, g, b) {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  if (d < 1e-6) return -1; // achromatic: no hue to be off by
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

/** Circular distance in [0,180]; an achromatic side has none to be off by. */
function hueDelta(a, b) {
  if (a < 0 || b < 0) return 0;
  const d = Math.abs(a - b);
  return Math.min(d, 360 - d);
}

/** Mean sRGB, per-channel spread and hue of a colour map, sampled every `stride` px. */
function meanColour(file, stride = 4, pivot = null) {
  const png = PNG.sync.read(fs.readFileSync(file));
  const stats = new ColourStats();
  let crushed = 0;
  for (let y = 0; y < png.height; y += stride) {
    for (let x = 0; x < png.width; x += stride) {
      const o = (y * png.width + x) << 2;
      const cr = png.data[o];
      const cg = png.data[o + 1];
      const cb = png.data[o + 2];
      const c = [cr, cg, cb];
      stats.add(cr, cg, cb);
      if (pivot && c.some((v, i) => v * pivot.g[i] + pivot.b[i] < 0)) crushed++;
    }
  }
  const mean = stats.mean();
  const spread = stats.sd();
  return {
    rgb: [mean.r, mean.g, mean.b],
    sd: [spread.r, spread.g, spread.b],
    hue: hueDeg(mean.r, mean.g, mean.b),
    pin: pivot ? (100 * crushed) / Math.max(stats.count, 1) : null
  };
}

/** The variant rows, parsed the way the other tools parse them (the table is TS). */
function readTable() {
  const src = fs.readFileSync(path.join(ROOT, 'src/config/materialVariants.ts'), 'utf8');
  const rows = [];
  const re = /\{\s*base:\s*'([^']+)',\s*asset:\s*'([^']+)'\s*\}/g;
  for (let m = re.exec(src); m; m = re.exec(src)) rows.push({ base: m[1], asset: m[2] });
  return rows;
}

/** The shader's gain band, read from the same TS so the numbers cannot drift. */
function readGainBand() {
  const src = fs.readFileSync(path.join(ROOT, 'src/config/materialVariants.ts'), 'utf8');
  const lo = /VARIANT_GAIN_LO = ([\d.]+)/.exec(src);
  const hi = /VARIANT_GAIN_HI = ([\d.]+)/.exec(src);
  if (!lo || !hi) throw new Error('VARIANT_GAIN_LO/HI not found in materialVariants.ts');
  return { lo: Number(lo[1]), hi: Number(hi[1]) };
}

/** Slice ids with a fetched colour map. */
function readSets() {
  const man = JSON.parse(fs.readFileSync(path.join(RAW, 'manifest.json'), 'utf8'));
  const out = new Set();
  for (const s of man.sets ?? []) {
    if (fs.existsSync(path.join(RAW, s.id, 'color.png'))) out.add(s.id);
  }
  return out;
}

const sets = readSets();
const variants = readTable();
const BAND = readGainBand();
if (!sets.size || !variants.length) {
  throw new Error('could not read assets/raw/manifest.json or the variant table');
}

const base = new Map();
for (const id of sets) {
  if (!id.startsWith('v_')) base.set(id, meanColour(path.join(RAW, id, 'color.png')));
}

const rows = [];
for (const v of variants) {
  const dir = `v_${v.asset}`;
  const b = base.get(v.base);
  if (!b) {
    rows.push({ line: `${v.base} ${v.asset} base ${v.base} has no colour map`, dHue: -1 });
    continue;
  }
  if (!sets.has(dir)) {
    rows.push({ line: `${v.base} ${v.asset} ${dir} not fetched`, dHue: -1 });
    continue;
  }
  // The same pivot shaders/lib/ground.glsl applies, in sRGB units (see the header caveat).
  const s0 = meanColour(path.join(RAW, dir, 'color.png'));
  const raw = [0, 1, 2].map((i) => b.sd[i] / Math.max(s0.sd[i], 1e-6));
  const gain = raw.map((g) => Math.min(BAND.hi, Math.max(BAND.lo, g)));
  const bias = [0, 1, 2].map((i) => b.rgb[i] - gain[i] * s0.rgb[i]);
  const s = meanColour(path.join(RAW, dir, 'color.png'), 4, { g: gain, b: bias });
  const d = hueDelta(b.hue, s.hue);
  const rgb = (a) => a.map((x) => x.toFixed(0)).join('/');
  const f3 = (a) => a.map((x) => x.toFixed(2)).join('/');
  // `sat` is the saturation ratio the (possibly clamped) gain leaves, 1 = matched: the
  // residual the eye may still see. `pin` is the share of texels a negative bias crushes
  // to black. Both are the numbers that decide whether this scan belongs in the table.
  const sat = gain.map((g, i) => (g * s0.sd[i]) / Math.max(b.sd[i], 1e-6));
  const clamped = raw.some((g) => g < BAND.lo || g > BAND.hi);
  rows.push({
    dHue: d,
    line:
      `${v.base.padEnd(12)} ${v.asset.padEnd(22)} ` +
      `base ${rgb(b.rgb)} h${b.hue.toFixed(0)} sd ${rgb(b.sd)} | ` +
      `scan ${rgb(s.rgb)} h${s.hue.toFixed(0)} sd ${rgb(s0.sd)} | ` +
      `dHue ${d.toFixed(1)} gain ${f3(gain)}${clamped ? ' (clamped)' : ''} ` +
      `sat ${f3(sat)} pin ${s.pin.toFixed(1)}%` +
      (d > HUE_MAX_DEG ? '  <-- DROP' : '')
  });
}

rows.sort((a, b) => b.dHue - a.dHue);
for (const r of rows) console.log(r.line);

const over = rows.filter((r) => r.dHue > HUE_MAX_DEG).length;
console.log(`\n${rows.length} variants, ${over} over ${HUE_MAX_DEG} deg (mean sRGB hue)`);
process.exit(over ? 1 : 0);
