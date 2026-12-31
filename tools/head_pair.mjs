#!/usr/bin/env node
/* head_pair.mjs - put a cropped, zoomed region of OUR plate beside a reference
 * photo at the SAME HEAD SIZE, so a head-shape review is one image read.
 *
 * Usage:
 *   node tools/head_pair.mjs <ours.png> <x> <y> <w> <h> <ref.png> <out.png> \
 *       [zoom=2] [refHeadBox=rx,ry,rw,rh] [ourHeadPx=N]
 *
 * Without refHeadBox the reference is box-filtered to the crop HEIGHT (its own
 * framing is unknown, so the two heads are only roughly matched).
 *
 * With refHeadBox (the reference photo's own HEAD bounding box) plus ourHeadPx
 * (our head's diameter inside the crop), the reference is resampled about its
 * head centre at exactly the scale that makes its head `ourHeadPx * zoom` output
 * pixels - the same size as ours. Pixels outside the reference get the matte.
 *
 * Invariants: pure pixel work (pngjs), no browser, no network - safe on any box.
 * pngjs decodes EVERYTHING to 8-bit RGBA, so the source stride is 4 - not a
 * `colorType` property, which pngjs does not expose (reading it yields
 * undefined, every index NaN, and the plate comes out as green stripes).
 * Our crop is nearest-neighbour scaled by `zoom` (a review crop must show real
 * pixels, not a resampler's guess); the reference is box-filtered because it is
 * being minified from a photograph. Throwaway review tool. */
import fs from 'node:fs';
import { PNG } from 'pngjs';

const [oursPath, xs, ys, ws, hs, refPath, outPath, zoomS, refBoxS, ourHeadS] =
  process.argv.slice(2);
const zoom = Number(zoomS ?? 2);
const [x, y, w, h] = [xs, ys, ws, hs].map(Number);
const refBox = refBoxS
  ? refBoxS.split(',').map(Number)
  : null;
const ourHead = Number(ourHeadS ?? 0);

const src = PNG.sync.read(fs.readFileSync(oursPath));
if (x < 0 || y < 0 || x + w > src.width || y + h > src.height) {
  console.error(`crop ${x},${y},${w},${h} outside ${src.width}x${src.height}`);
  process.exit(2);
}
const ow = w * zoom;
const oh = h * zoom;
const ref = PNG.sync.read(fs.readFileSync(refPath));
const gap = 8;
const out = new PNG({ width: ow + gap + ow, height: oh });
/* white matte so a gap or a reference edge is not read as a black object */
for (let i = 0; i < out.data.length; i += 4) {
  out.data[i] = out.data[i + 1] = out.data[i + 2] = 255;
  out.data[i + 3] = 255;
}
for (let j = 0; j < oh; j++) {
  const sy = y + Math.floor(j / zoom);
  for (let i = 0; i < ow; i++) {
    const sx = x + Math.floor(i / zoom);
    const s = (sy * src.width + sx) * 4;
    const d = (j * out.width + i) * 4;
    out.data[d] = src.data[s];
    out.data[d + 1] = src.data[s + 1];
    out.data[d + 2] = src.data[s + 2];
    out.data[d + 3] = 255;
  }
}

/* box-average the reference into the right-hand panel */
const put = (i, j, r, g, b) => {
  const d = (j * out.width + ow + gap + i) * 4;
  out.data[d] = Math.round(r);
  out.data[d + 1] = Math.round(g);
  out.data[d + 2] = Math.round(b);
};
if (refBox && ourHead > 0) {
  const [rx, ry, rw, rh] = refBox;
  /* one output pixel covers `step` reference pixels; the head must come out
   * ourHead * zoom output pixels wide, exactly as it does on our panel */
  const step = rw / (ourHead * zoom);
  const cx = rx + rw / 2;
  const cy = ry + rh / 2;
  for (let j = 0; j < oh; j++) {
    for (let i = 0; i < ow; i++) {
      const u0 = cx + ((i - ow / 2) * step);
      const v0 = cy + ((j - oh / 2) * step);
      const i0 = Math.floor(u0), j0 = Math.floor(v0);
      const i1 = Math.max(i0 + 1, Math.floor(u0 + step));
      const j1 = Math.max(j0 + 1, Math.floor(v0 + step));
      let r = 0, g = 0, b = 0, n = 0;
      for (let sy = j0; sy < Math.min(j1, ref.height); sy++) {
        if (sy < 0) continue;
        for (let sx = i0; sx < Math.min(i1, ref.width); sx++) {
          if (sx < 0) continue;
          const s = (sy * ref.width + sx) * 4;
          r += ref.data[s]; g += ref.data[s + 1]; b += ref.data[s + 2]; n++;
        }
      }
      if (n) put(i, j, r / n, g / n, b / n);
    }
  }
  console.log(
    `${outPath} ${out.width}x${out.height} (ours ${ow}x${oh} zoom ${zoom} | ref head ${rw}x${rh} -> ${ourHead * zoom} px)`
  );
} else {
  const rw = ow;
  for (let j = 0; j < oh; j++) {
    const j0 = Math.floor((j * ref.height) / oh);
    const j1 = Math.max(j0 + 1, Math.floor(((j + 1) * ref.height) / oh));
    for (let i = 0; i < rw; i++) {
      const i0 = Math.floor((i * ref.width) / rw);
      const i1 = Math.max(i0 + 1, Math.floor(((i + 1) * ref.width) / rw));
      let r = 0, g = 0, b = 0, n = 0;
      for (let sy = j0; sy < Math.min(j1, ref.height); sy++) {
        for (let sx = i0; sx < Math.min(i1, ref.width); sx++) {
          const s = (sy * ref.width + sx) * 4;
          r += ref.data[s]; g += ref.data[s + 1]; b += ref.data[s + 2]; n++;
        }
      }
      put(i, j, r / n, g / n, b / n);
    }
  }
  console.log(
    `${outPath} ${out.width}x${out.height} (ours ${ow}x${oh} zoom ${zoom} | ref height-fit ${rw}x${oh})`
  );
}

fs.writeFileSync(outPath, PNG.sync.write(out));
