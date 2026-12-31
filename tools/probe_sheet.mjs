/* probe_sheet.mjs - tile several PNGs into one contact sheet.
 *
 * Why: comparing a visual regression across commits costs one image read per
 * PNG. A sheet of 8-12 thumbnails (same pose, different build) answers "which
 * commit changed the look" in a single look, and the file can be kept in the
 * tracker folder for the review.
 *
 * Usage: node tools/probe_sheet.mjs --out=/tmp/sheet.png [--cols=4] [--scale=0.33] a.png b.png ...
 * Cells are laid out left-to-right, top-to-bottom, in argument order; each is
 * outlined so cell borders are never mistaken for image content.
 * Exit code: 0 on success, 1 if a file is missing or sizes differ.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const argv = process.argv.slice(2);
const files = argv.filter((a) => !a.startsWith('--'));
const opt = (name, dflt) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : dflt;
};
const out = opt('out', '/tmp/sheet.png');
const cols = Number(opt('cols', 4));
const scale = Number(opt('scale', 0.33));

const srcs = files.map((f) => ({ f, png: PNG.sync.read(readFileSync(f)) }));
const w0 = srcs[0].png.width;
const h0 = srcs[0].png.height;
for (const s of srcs)
  if (s.png.width !== w0 || s.png.height !== h0) {
    console.error(`probe_sheet: ${s.f} is ${s.png.width}x${s.png.height}, expected ${w0}x${h0}`);
    process.exit(1);
  }
const cw = Math.max(1, Math.round(w0 * scale));
const ch = Math.max(1, Math.round(h0 * scale));
const rows = Math.ceil(srcs.length / cols);
const sheet = new PNG({ width: cw * cols, height: ch * rows });

/** Nearest-neighbour downscale of one source into the sheet cell. */
function blit(src, ox, oy) {
  for (let y = 0; y < ch; y++) {
    const sy = Math.min(h0 - 1, Math.floor(y / scale));
    for (let x = 0; x < cw; x++) {
      const sx = Math.min(w0 - 1, Math.floor(x / scale));
      const si = (sy * w0 + sx) * 4;
      const di = ((oy + y) * sheet.width + (ox + x)) * 4;
      sheet.data[di] = src.data[si];
      sheet.data[di + 1] = src.data[si + 1];
      sheet.data[di + 2] = src.data[si + 2];
      sheet.data[di + 3] = 255;
    }
  }
}

srcs.forEach((s, i) => {
  const cx = (i % cols) * cw;
  const cy = ((i / cols) | 0) * ch;
  blit(s.png, cx, cy);
  // 1 px cell border, so a plate edge inside a thumbnail is never the border.
  for (let x = 0; x < cw; x++) {
    for (const y of [cy, cy + ch - 1]) {
      const d = (y * sheet.width + cx + x) * 4;
      sheet.data[d] = 255;
      sheet.data[d + 1] = 0;
      sheet.data[d + 2] = 255;
    }
  }
  for (let y = 0; y < ch; y++) {
    for (const x of [cx, cx + cw - 1]) {
      const d = (y * sheet.width + x) * 4 + cy * sheet.width * 4;
      sheet.data[d] = 255;
      sheet.data[d + 1] = 0;
      sheet.data[d + 2] = 255;
    }
  }
});

writeFileSync(out, PNG.sync.write(sheet));
console.log(`wrote ${out} (${sheet.width}x${sheet.height}) from ${srcs.length} shots, order:`);
srcs.forEach((s, i) => console.log(`  ${i + 1}. ${s.f}`));
