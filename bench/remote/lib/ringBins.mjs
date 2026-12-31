/* ringBins.mjs - pair a ray-marched ground distance with the plate's colour and
 * reduce it to a Lab-vs-distance profile. One definition, used by the ring gate
 * and the form-window A/B (`linab`) in seam_gate.mjs, so both read colour the
 * same way.
 * Inputs: a puppeteer page sitting at the pose (?bench=1 so window.__APP exists),
 * the plate path to write, and { grid, maxDist, minPx } = march cell in px, march
 * reach in m, minimum pixels for a bin to count.
 * Outputs: { bins, hits, scale } - bins are { lo, hi, count, L, a, b } medians
 * over the binEdges ladder, hits the sampled pixel count, scale the plate/march
 * scale that was applied (1 for a plain viewport screenshot).
 * Invariant: RING_PAGE marches in CSS px and the plate is screenshot-sized, so a
 * distance and its colour refer to the same pixel. `scale` is reported because a
 * mismatch there shifts the whole profile silently: the old buffer-space march at
 * `?res` 0.75 dropped 43.75 % of the frame and faked a +13..+28 Lab lift in a
 * D=0 vs D=20 A/B (measured 11-06).
 * How to change safely: the plate is taken AFTER the march, so any camera move
 * between the two breaks the pairing - keep settleAndHold's hold in place, and
 * re-run the ring gate on a build you know is clean when touching this. */
import fs from 'node:fs';
import { PNG } from 'pngjs';
import { savePng } from './capture.mjs';
import { RING_PAGE, binEdges, profileFromSamples } from './seam.mjs';

export async function ringBins(page, platePath, { grid, maxDist, minPx }) {
  const march = await page.evaluate(`${RING_PAGE}(${JSON.stringify({ grid, maxDist })})`);
  const backend = await page.evaluate('window.__STRAND.info().gpuBackend');
  await savePng(page, backend, platePath);
  const png = PNG.sync.read(fs.readFileSync(platePath));
  const buf = Buffer.from(march.dist, 'base64');
  const dist = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4));
  const samples = [];
  /* plate px = cell centre * (plate size / march size): 1 for a 1:1 viewport
   * screenshot, and still the right pixel when plate and CSS canvas differ
   * (deviceScaleFactor != 1, or a plate made by the old buffer-space march). */
  const kx = png.width / march.W;
  const ky = png.height / march.H;
  let hits = 0;
  for (let r = 0; r < march.rows; r++) {
    for (let c = 0; c < march.cols; c++) {
      const d = dist[r * march.cols + c];
      if (!(d > 0)) continue;
      const sx = Math.round((c + 0.5) * march.grid * kx);
      const sy = Math.round((r + 0.5) * march.grid * ky);
      if (sx >= png.width || sy >= png.height) continue;
      const p = (sy * png.width + sx) * 4;
      samples.push({ d, r: png.data[p], g: png.data[p + 1], b: png.data[p + 2] });
      hits++;
    }
  }
  return {
    bins: profileFromSamples(samples, binEdges(maxDist), minPx),
    hits,
    scale: [+kx.toFixed(3), +ky.toFixed(3)]
  };
}
