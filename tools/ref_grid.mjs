#!/usr/bin/env node
/* ref_grid.mjs - near-ground contact sheet: OUR latest
 * shot of each Phase A pose next to its Fab reference, every tile labelled
 * with its near_stats line, so the review reviews numbers and pixels in one
 * image.
 *
 * Rows:
 *   hill_near    vs reference 01 (open meadow with a foreground sward band)
 *   flower_close vs reference 06 (daisies + dandelions over a close sward -
 *                  its bottom third is exactly the band near_stats measures)
 *   forest_floor vs reference 10 (moss + ferns on a fallen log under a forest)
 *
 * Inputs:  bench/shots/<run>/<pose>.png (newest by mtime wins), reference jpg.
 * Output:  bench/shots/<YYYY-MM-DD>_ref_grid.jpg ONLY - gitignored, and the
 *          reference images are LOCAL ONLY (`.git/info/exclude` covers
 *          reference/): NEVER commit the grid or the refs.
 * Stats:   the same nearStats() the gates use (tools/near_stats.mjs), printed
 *          to stdout as a table for docs/G4_NEAR_GROUND.md.
 * How to change safely: keep one tile = one image + its own stats line; do not
 * average or blend tiles - the point is side-by-side, not a composite. */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { loadRgb, nearStats } from './near_stats.mjs';
import { pathToFileURL } from 'node:url';
const ROOT = path.resolve(import.meta.dirname, '..');
const SHOTS = path.join(ROOT, 'bench', 'shots');
const REFS = path.join(ROOT, 'reference');

const ROWS = [
  { pose: 'hill_near', ref: 'fab_mountain_meadow_01.jpg', refName: 'ref 01' },
  { pose: 'flower_close', ref: 'fab_mountain_meadow_06.jpg', refName: 'ref 06' },
  { pose: 'forest_floor', ref: 'fab_mountain_meadow_10.jpg', refName: 'ref 10' },
];

const TILE_W = 800;
const TILE_H = 450;
const LABEL_H = 44;
const GAP = 16;

/** Newest bench/shots/**\/<pose>*.png by mtime; null if none. The prefix
 * match is required: gl_repro writes <pose>_pan<deg>_NN.png
 * and bench --shots writes <pose>.png - the old exact-name search kept feeding
 * the grid stale bench shots after every gl_repro re-shoot. */
function newestShot(pose) {
  let best = null;
  for (const dir of fs.readdirSync(SHOTS)) {
    const d = path.join(SHOTS, dir);
    if (!fs.statSync(d).isDirectory()) continue;
    for (const f of fs.readdirSync(d)) {
      if (!f.startsWith(`${pose}_`) && f !== `${pose}.png`) continue;
      if (!f.endsWith('.png')) continue;
      const p = path.join(d, f);
      const m = fs.statSync(p).mtimeMs;
      if (!best || m > best.m) best = { p, m };
    }
  }
  return best;
}

/** One tile: the image (cover-cropped to TILE_W x TILE_H) over its label. */
async function tile(srcPath, title) {
  const { rgb, width, height } = await loadRgb(srcPath);
  const s = nearStats(rgb, width, height);
  const img = await sharp(srcPath)
    .resize(TILE_W, TILE_H, { fit: 'cover' })
    .png()
    .toBuffer();
  const label = `<svg width="${TILE_W}" height="${LABEL_H}">
<rect width="${TILE_W}" height="${LABEL_H}" fill="#101014"/>
<text x="8" y="17" font-family="DejaVu Sans, sans-serif" font-size="13" fill="#e8e8e8">${title}</text>
<text x="8" y="36" font-family="DejaVu Sans Mono, monospace" font-size="13" fill="#9ad0a0">FOL ${s.FOL.toFixed(3)}  GR ${s.GR.toFixed(3)}  LUMA ${s.LUMA.toFixed(1)}  BARE ${s.BARE.toFixed(3)}</text>
</svg>`;
  const lab = await sharp(Buffer.from(label)).png().toBuffer();
  return { buf: img, lab, stats: s };
}

async function main() {
  const out = path.join(
    SHOTS,
    `${new Date().toISOString().slice(0, 10)}_ref_grid.jpg`
  );
  const W = GAP + TILE_W + GAP + TILE_W + GAP;
  const rowH = TILE_H + LABEL_H + GAP;
  const H = GAP + ROWS.length * rowH;
  const canvas = sharp({
    create: { width: W, height: H, channels: 3, background: '#26262c' },
  });
  const comps = [];
  const table = [];
  for (let r = 0; r < ROWS.length; r++) {
    const { pose, ref, refName } = ROWS[r];
    const shot = newestShot(pose);
    if (!shot) throw new Error(`no shot for pose ${pose} under ${SHOTS}`);
    const refPath = path.join(REFS, ref);
    const [ours, refT] = await Promise.all([
      tile(shot.p, `${pose}  (ours: ${path.basename(path.dirname(shot.p))}/${pose}.png)`),
      tile(refPath, `${refName}  (${ref})`),
    ]);
    const y = GAP + r * rowH;
    comps.push(
      { input: ours.buf, left: GAP, top: y },
      { input: ours.lab, left: GAP, top: y + TILE_H },
      { input: refT.buf, left: GAP * 2 + TILE_W, top: y },
      { input: refT.lab, left: GAP * 2 + TILE_W, top: y + TILE_H }
    );
    table.push({ pose, ref: refName, ours: ours.stats, refStats: refT.stats });
  }
  await canvas
    .composite(comps)
    .jpeg({ quality: 88 })
    .toFile(out);
  console.log(out);
  console.log('pose\tours FOL\tours GR\tours LUMA\tours BARE\tref\tref FOL\tref GR\tref LUMA\tref BARE');
  for (const t of table)
    console.log(
      `${t.pose}\t${t.ours.FOL.toFixed(3)}\t${t.ours.GR.toFixed(3)}\t${t.ours.LUMA.toFixed(1)}\t${t.ours.BARE.toFixed(3)}\t${t.ref}\t${t.refStats.FOL.toFixed(3)}\t${t.refStats.GR.toFixed(3)}\t${t.refStats.LUMA.toFixed(1)}\t${t.refStats.BARE.toFixed(3)}`
    );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => {
    console.error(String(e.stack ?? e));
    process.exit(1);
  });
