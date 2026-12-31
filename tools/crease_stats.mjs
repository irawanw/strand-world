/* crease_stats.mjs - throwaway triage (P2.0b1): look for LOD ring creases.
 * A crease is a THIN tonal fold: a |Laplacian| spike that is isolated along the
 * scanline. Terrain shading is broad, so it stays dark; the ring boundary where
 * two LOD levels disagree about the slope lights up as a curve.
 * Modes:
 *   default   spikes per 10k ground pixels + the worst row
 *   --crop    also write a 3x upscale of the band around the worst row
 *   --lap     also write |Laplacian| x24 (a fold becomes a bright curve)
 * Run: node tools/crease_stats.mjs [--crop] [--lap] a.png b.png ...
 * Threshold: STRAND_CREASE_T (|Laplacian| per pixel, default 0.0015). */
import fs from 'node:fs';
import { PNG } from 'pngjs';

const crop = process.argv.includes('--crop');
const lap = process.argv.includes('--lap');
const files = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const T = Number(process.env.STRAND_CREASE_T ?? 0.0015);
const luma = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

for (const p of files) {
  const png = PNG.sync.read(fs.readFileSync(p));
  const { width: w, height: h, data } = png;
  const L = new Float32Array(w * h);
  for (let i = 0, j = 0; j < L.length; j++, i += 4) L[j] = luma(data[i], data[i + 1], data[i + 2]);
  const lapAt = (c) => Math.abs(4 * L[c] - L[c - 1] - L[c + 1] - L[c - w] - L[c + w]);
  // horizon per column: first row from the top that differs from the sky pixel
  const sky = [data[0], data[1], data[2]];
  const horizon = new Int32Array(w);
  for (let x = 0; x < w; x++) {
    horizon[x] = h;
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) << 2;
      const dr = data[i] - sky[0],
        dg = data[i + 1] - sky[1],
        db = data[i + 2] - sky[2];
      if (dr * dr + dg * dg + db * db >= 24 * 24) {
        horizon[x] = y;
        break;
      }
    }
  }
  const spikes = new Int32Array(h);
  let ground = 0;
  for (let y = Math.floor(h * 0.25) + 8; y < h - 8; y++) {
    for (let x = 8; x < w - 8; x++) {
      if (y <= horizon[x] + 8) continue; // sky or the silhouette edge
      ground++;
      const c = y * w + x;
      if (lapAt(c) < T) continue;
      if (Math.max(lapAt(c + 6), lapAt(c - 6)) < T / 3) spikes[y]++;
    }
  }
  const total = spikes.reduce((a, b) => a + b, 0);
  let best = 0;
  for (let y = 1; y < h; y++) if (spikes[y] > spikes[best]) best = y;
  console.log(
    `${p.split('/').pop()} ground=${ground} spikes=${total} ` +
      `per10k=${((10000 * total) / Math.max(1, ground)).toFixed(2)} worstRow=${best} ` +
      `(${spikes[best]} px)`
  );

  if (lap) {
    const out = new PNG({ width: w, height: h });
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const c = y * w + x;
        const v = Math.min(255, Math.round(lapAt(c) * 255 * 24));
        const o = c << 2;
        out.data[o] = v;
        out.data[o + 1] = v;
        out.data[o + 2] = v;
        out.data[o + 3] = 255;
      }
    }
    const dest = p.replace(/\.png$/, '_lap.png');
    fs.writeFileSync(dest, PNG.sync.write(out));
    console.log(`  wrote ${dest} (|laplacian| x24)`);
  }

  if (!crop) continue;
  const y0 = Math.max(0, best - 60);
  const y1 = Math.min(h, best + 60);
  const out = new PNG({ width: w * 3, height: (y1 - y0) * 3 });
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) << 2;
      for (let dy = 0; dy < 3; dy++) {
        for (let dx = 0; dx < 3; dx++) {
          const d = (((y - y0) * 3 + dy) * out.width + x * 3 + dx) << 2;
          out.data[d] = data[s];
          out.data[d + 1] = data[s + 1];
          out.data[d + 2] = data[s + 2];
          out.data[d + 3] = 255;
        }
      }
    }
  }
  const dest = p.replace(/\.png$/, '_crease.png');
  fs.writeFileSync(dest, PNG.sync.write(out));
  console.log(`  wrote ${dest} (rows ${y0}-${y1}, 3x)`);
}
