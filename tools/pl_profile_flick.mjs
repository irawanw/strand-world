/* flick.mjs — X10SEA_R3 R2: the "is the fade dotted?" metric, one load per arm.
 * Purpose: the grass/tree fades used to be a 4x4 bayer screen door, which reads as a
 * grid of pale dots on thin blades. The test the playbook asks for is a SECOND
 * DIFFERENCE (the dot pattern is high-frequency in space and flips between frames).
 * There is no camera setter in `__STRAND`, so this measures the same quantity two ways
 * on the still, user-named camera:
 *   spatial  - mean |I(x,y) - (I(x-1,y) + I(x+1,y)) / 2| over the grass crop: a dot
 *              pattern is a spike here, a smooth fade is not;
 *   temporal - the same second difference between two captures ~4 frames apart (the
 *              sward sways between them, so a per-frame dot flip shows up).
 * Usage: node flick.mjs "<query>" [clipX,clipY,clipW,clipH]
 * Output: one JSON line {query, spatial, temporal, mean, lowerMean, errCount}.
 * Invariants: one Chrome, closed in finally; WebGPU capture only through
 * __STRAND.captureFrame() (a plain page screenshot of a WebGPU canvas is black);
 * never a second navigation. Pixels are compared in 8-bit sRGB, same as a plate.
 * How to change safely: keep BOTH numbers - they answer different questions, and the
 * one that moves tells you which artefact you are looking at. */
import { withProbePage } from './probePage.mjs';

const [query = '', clip = ''] = process.argv.slice(2);
const [cx, cy, cw, ch] = (clip ? clip.split(',').map(Number) : []);

await withProbePage(query, async ({ page, errs }) => {
  await new Promise((r) => setTimeout(r, 6000));
  // The app decodes its own capture to an <img>; hand back raw RGBA through a canvas.
  const grab = () => page.evaluate(async () => {
    const url = await globalThis.window.__STRAND.captureFrame();
    const img = document.createElement('img'); // `Image` is not in the lint globals
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height);
    return { w: c.width, h: c.height, data: Array.from(d.data) };
  });
  const a = await grab();
  await new Promise((r) => setTimeout(r, 130));
  const b = await grab();
  const W = a.w, H = a.h;
  const x0 = Number.isFinite(cx) ? cx : 0;
  const y0 = Number.isFinite(cy) ? cy : Math.floor(H * 0.5);
  const x1 = Number.isFinite(cw) ? Math.min(W, x0 + cw) : W;
  const y1 = Number.isFinite(ch) ? Math.min(H, y0 + ch) : H;
  const lum = (img, i) => 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2];
  let spatial = 0, temporal = 0, mean = 0, lower = 0, n = 0, nl = 0;
  for (let y = y0 + 1; y < y1 - 1; y++) {
    for (let x = x0 + 1; x < x1 - 1; x++) {
      const i = (y * W + x) * 4;
      const l = lum(a, i), lx = lum(a, i - 4), rx = lum(a, i + 4);
      spatial += Math.abs(l - (lx + rx) / 2);
      temporal += Math.abs(l - lum(b, i));
      mean += l;
      n++;
      if (y > H * 0.5) { lower += l; nl++; }
    }
  }
  console.log(JSON.stringify({
    query: query.slice(-60),
    spatial: +(spatial / Math.max(1, n)).toFixed(3),
    temporal: +(temporal / Math.max(1, n)).toFixed(3),
    mean: +(mean / Math.max(1, n)).toFixed(1),
    lowerMean: +(lower / Math.max(1, nl)).toFixed(1),
    clip: [x0, y0, x1, y1], errCount: errs.length
  }));
});

