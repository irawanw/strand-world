/* seam.mjs - shared math for the seam gate (ring distance profile + walk pop scan).
 * Purpose: the gate measures the terrain's distance-to-colour response two ways:
 * a CPU ray-march (no screenshots) and a real walk (consecutive frames). This
 * module holds the parts the remote driver and any local re-analysis share:
 * sRGB->Lab, the distance-bin ladder, the per-bin median, the ring-step metric,
 * the walk frame metrics, and the page-side ray-march source (a string the driver
 * injects into the browser). The Lab definition lives HERE, node-side, and the
 * page returns raw RGB grouped by distance bin - so there is no second colour
 * space to keep in sync, and the two measurements use identical arithmetic.
 * Inputs: raw RGB samples or decoded PNG frames ({ width, height, data }).
 * Outputs: Lab medians, step metrics, waypoints.
 * How to change safely: the bin ladder (binEdges) is the single definition - the
 * page sampler is handed the same `edges`, so a bin change lands in one place.
 * Keep the page source self-contained (no imports): it runs inside the browser. */
/* global window, btoa */

/** sRGB byte triple -> CIE Lab (D65). Euclidean distance in this space is the
 * perceptual "did the colour change" metric used by both the ring and the walk. */
export function srgbToLab(r, g, b) {
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const R = lin(r);
  const G = lin(g);
  const B = lin(b);
  const X = R * 0.4124564 + G * 0.3575761 + B * 0.1804375;
  const Y = R * 0.2126729 + G * 0.7151522 + B * 0.072175;
  const Z = R * 0.0193339 + G * 0.119192 + B * 0.9503041;
  const f = (t) => (t > 0.008856451679 ? Math.cbrt(t) : t * 7.787037037 + 0.137931034);
  const fx = f(X / 0.95047);
  const fy = f(Y);
  const fz = f(Z / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** Euclidean Lab distance (CIE76). */
export function labDist(a, b) {
  const dl = a[0] - b[0];
  const da = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dl * dl + da * da + db * db);
}

/** Distance-bin ladder: 2 m up to 30 m, then 5 m up to 150 m, then 20 m beyond.
 * Returns the bin EDGES; bin i covers [edges[i], edges[i+1]). The page sampler is
 * binned by these exact edges, so node and page never disagree about bin bounds. */
export function binEdges(maxDist) {
  const e = [];
  for (let d = 0; d <= 30; d += 2) e.push(d);
  for (let d = 35; d <= 150; d += 5) e.push(d);
  for (let d = 170; d <= maxDist; d += 20) e.push(d);
  return e;
}

function binIndex(edges, d) {
  for (let i = 0; i + 1 < edges.length; i++) if (d >= edges[i] && d < edges[i + 1]) return i;
  return -1;
}

/** Median of a numeric array (NaN on empty). */
export function median(xs) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Group raw {d,r,g,b} samples by the bin ladder, drop bins under `minPx` pixels,
 * and reduce each kept bin to a median Lab. This is the profile the plot and the
 * step metric consume; the median is why the profile is independent of the grass
 * on screen (grass pixels and ground pixels both land in the same distance bin). */
export function profileFromSamples(samples, edges, minPx = 200) {
  const bins = edges.slice(0, -1).map((lo, i) => ({ lo, hi: edges[i + 1], count: 0, L: [], a: [], b: [] }));
  for (const s of samples) {
    const i = binIndex(edges, s.d);
    if (i < 0) continue;
    const lab = srgbToLab(s.r, s.g, s.b);
    const bn = bins[i];
    bn.count++;
    bn.L.push(lab[0]);
    bn.a.push(lab[1]);
    bn.b.push(lab[2]);
  }
  return bins
    .filter((bn) => bn.count >= minPx)
    .map((bn) => ({ lo: bn.lo, hi: bn.hi, count: bn.count, L: median(bn.L), a: median(bn.a), b: median(bn.b) }));
}

/** The ring step: the largest perceptual jump between two NEIGHBOURING valid bins,
 * overall and inside each named handover band. A clean distance-to-colour ramp
 * scores near zero; a tier cut shows as one big step at the cut distance. `at` is
 * the near edge (metres) of the bin where the overall jump lands. */
export function ringStep(bins, bands) {
  const jumps = [];
  for (let i = 1; i < bins.length; i++) {
    const p = bins[i - 1];
    const c = bins[i];
    jumps.push({ at: c.lo, d: labDist([p.L, p.a, p.b], [c.L, c.a, c.b]) });
  }
  const overall = jumps.length ? Math.max(...jumps.map((j) => j.d)) : 0;
  const at = jumps.length ? jumps.reduce((m, j) => (j.d > m.d ? j : m)).at : NaN;
  const byBand = {};
  for (const band of bands) {
    const inBand = jumps.filter((j) => j.at >= band.lo && j.at < band.hi).map((j) => j.d);
    byBand[band.name] = inBand.length ? Math.max(...inBand) : 0;
  }
  return { overall, at, byBand };
}

/** Mean Lab over a whole frame (stride 7 px keeps it cheap on a full-res PNG). */
export function frameMeanLab(png) {
  const { data } = png;
  let L = 0;
  let a = 0;
  let b = 0;
  let n = 0;
  for (let p = 0; p < data.length; p += 4 * 7) {
    const lab = srgbToLab(data[p], data[p + 1], data[p + 2]);
    L += lab[0];
    a += lab[1];
    b += lab[2];
    n++;
  }
  return [L / n, a / n, b / n];
}

/** Mean Rec.709 luma (0..255, sRGB bytes) over a rect `[x0,y0,x1,y1)` of a frame.
 * The band-mean-step test: consecutive frames' difference over a fixed crest band
 * catches a whole-field recolour (a tier pop) that `bandChange`/`blockSpike` miss,
 * because those threshold per-block changed-pixel SHARE and a faint straight band
 * shifts the mean without flipping a single block past the share gate. */
export function regionLuma(png, rect) {
  const [x0, y0, x1, y1] = rect;
  const { width: W, data } = png;
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = 4 * (y * W + x);
      sum += 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
      n++;
    }
  }
  return n ? sum / n : 0;
}

/** Changed-pixel analysis of two consecutive walk frames, over the TOP `frac` of
 * the frame (the far half, where a distance pop shows). Returns the share of that
 * band that changed by more than `tol` (summed channel delta), plus the single
 * `block`-px block with the highest change share and its column/row. */
export function bandChange(pngA, pngB, { tol = 12, frac = 0.6, block = 32 } = {}) {
  const { width: W, height: H, data: A } = pngA;
  const B = pngB.data;
  const yBot = Math.floor(H * frac);
  const cols = Math.ceil(W / block);
  const rows = Math.ceil(yBot / block);
  const blockChanged = new Float64Array(cols * rows);
  const blockTotal = new Float64Array(cols * rows);
  let changed = 0;
  let total = 0;
  for (let y = 0; y < yBot; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      const d = Math.abs(A[p] - B[p]) + Math.abs(A[p + 1] - B[p + 1]) + Math.abs(A[p + 2] - B[p + 2]);
      const ch = d > tol ? 1 : 0;
      changed += ch;
      total++;
      const bi = ((y / block) | 0) * cols + ((x / block) | 0);
      blockChanged[bi] += ch;
      blockTotal[bi]++;
    }
  }
  let maxShare = 0;
  let maxCol = 0;
  let maxRow = 0;
  for (let bi = 0; bi < cols * rows; bi++) {
    const s = blockTotal[bi] ? blockChanged[bi] / blockTotal[bi] : 0;
    if (s > maxShare) {
      maxShare = s;
      maxCol = bi % cols;
      maxRow = (bi / cols) | 0;
    }
  }
  return { share: total ? changed / total : 0, maxBlockShare: maxShare, maxCol, maxRow };
}

/** Far-band changed-pixel analysis (the 1a fix): the share of the [lo,hi] metre
 * ground band - `grid` is a decoded RING_PAGE ray-march ({ cols, rows, grid,
 * dist }) - that changed by more than `tol` between two consecutive walk
 * frames, plus the worst `block`-px block's share and its column/row.
 *
 * Why this exists: the whole-frame `bandChange` blockSpike is blind to a
 * localized far pop. Walking 0.25 m scrolls the NEAR ground so hard that most of
 * its blocks change every step, so the rolling-median baseline is high and a
 * far-band pop (a few sparse sub-pixel blades appearing/vanishing 60-100 m out)
 * never stands out - a deliberate far-tier pop measured a blockSpike of exactly
 * 1.0. Restricting to the 40-120 m band drops the scroll-dominated near ground,
 * so the same pop lights up the blocks it actually touched. Returns
 * { share, maxBlockShare, maxCol, maxRow, farPx }. */
export function farBandChange(pngA, pngB, grid, { lo = 40, hi = 120, tol = 12, block = 32 } = {}) {
  const { width: W, height: H, data: A } = pngA;
  const B = pngB.data;
  const { cols, rows, grid: g, dist } = grid;
  const perBlock = Math.max(1, Math.round(block / g)); // march cells per block side
  const colsB = Math.ceil(cols / perBlock);
  const rowsB = Math.ceil(rows / perBlock);
  const changed = new Float64Array(colsB * rowsB);
  const total = new Float64Array(colsB * rowsB);
  let changedAll = 0;
  let totalAll = 0;
  for (let r = 0; r < rows; r++) {
    const y = Math.min(H - 1, ((r + 0.5) * g) | 0);
    const rb = (r / perBlock) | 0;
    for (let c = 0; c < cols; c++) {
      const d = dist[r * cols + c];
      if (!(d >= lo && d <= hi)) continue; // sky (-1) and the near band drop out
      const x = Math.min(W - 1, ((c + 0.5) * g) | 0);
      const p = (y * W + x) * 4;
      const dd = Math.abs(A[p] - B[p]) + Math.abs(A[p + 1] - B[p + 1]) + Math.abs(A[p + 2] - B[p + 2]);
      const ch = dd > tol ? 1 : 0;
      const bi = rb * colsB + ((c / perBlock) | 0);
      changed[bi] += ch;
      total[bi]++;
      changedAll += ch;
      totalAll++;
    }
  }
  let maxShare = 0;
  let maxCol = 0;
  let maxRow = 0;
  for (let bi = 0; bi < colsB * rowsB; bi++) {
    if (total[bi] < 12) continue; // too few far px in a block to trust it
    const s = changed[bi] / total[bi];
    if (s > maxShare) { maxShare = s; maxCol = bi % colsB; maxRow = (bi / colsB) | 0; }
  }
  return { share: totalAll ? changedAll / totalAll : 0, maxBlockShare: maxShare, maxCol, maxRow, farPx: totalAll };
}

/** Centred rolling median over a window of `win` samples (the walk's baseline). */
export function rollingMedian(xs, win = 9) {
  const half = win >> 1;
  return xs.map((_, i) => median(xs.slice(Math.max(0, i - half), Math.min(xs.length, i + half + 1))));
}

/** Waypoints along `yaw` from (x0,z0), `stepM` apart, for `distM` metres. `y` is
 * deliberately NOT set: the app seats the camera at ground + eye height, and
 * `timeOfDay` is the FRACTION the Pose object takes (hours / 24), not hours. */
export function walkRoute(x0, z0, yaw, pitch, tHours, stepM, distM) {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const n = Math.round(distM / stepM);
  const out = [];
  for (let i = 0; i <= n; i++) out.push({ x: x0 + i * stepM * fx, z: z0 + i * stepM * fz, yaw, pitch, timeOfDay: tHours / 24 });
  return out;
}

/** Page-side ray-march (a string the driver injects via page.evaluate). For each
 * grid pixel it unprojects through the live camera (matrixWorld * inverse-proj),
 * marches the ray against __STRAND.heightAt (the same CPU field the mesh was
 * baked from), and records the slant distance to the hit in metres (-1 = sky).
 * It reads NO colour - the driver pairs these distances with the screenshot in
 * node, so the page needs no colour space and no canvas readback. Needs ?bench=1
 * so window.__APP exists. Returns base64 of a Float32Array (row-major, `cols`)
 * plus the CSS size it marched (`W`, `H`), so the driver can map a cell to a
 * plate pixel at any render resolution.
 * GRID IN CSS PIXELS, never `canvas.width` (the DRAWING BUFFER): a screenshot is
 * CSS-sized, so at `?res` < 1 a buffer-space grid pairs each distance with a
 * colour from a shifted part of the plate and silently drops the right and
 * bottom (1 - res^2) of the frame. Measured 11-06 at res 0.75: hits scaled by
 * exactly 0.5625, and a D=0 (res 1) vs D=20 (res 0.75) ring A/B reported a fake
 * +13..+28 Lab lift that was pure misregistration. NDC is resolution-free, so
 * CSS px costs only 1/res^2 extra cells and lands on the pixel the reader sees. */
export const RING_PAGE = `(${(opts) => {
  const app = window.__APP;
  if (!app || !app.camera) throw new Error('seam: __APP.camera missing (page needs ?bench=1)');
  const cam = app.camera;
  const canvas = app.renderer.domElement;
  const W = canvas.clientWidth || canvas.width;
  const H = canvas.clientHeight || canvas.height;
  const grid = opts.grid;
  const maxDist = opts.maxDist;
  const pm = cam.projectionMatrixInverse.elements;
  const mw = cam.matrixWorld.elements;
  const cx = mw[12];
  const cy = mw[13];
  const cz = mw[14];
  const ha = (x, z) => window.__STRAND.heightAt(x, z);
  const cols = Math.floor(W / grid);
  const rows = Math.floor(H / grid);
  const dist = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const ndcY = 1 - 2 * ((r + 0.5) * grid) / H;
    for (let c = 0; c < cols; c++) {
      const ndcX = 2 * ((c + 0.5) * grid) / W - 1;
      const ow = pm[3] * ndcX + pm[7] * ndcY + pm[11] * 0.5 + pm[15];
      const ox = (pm[0] * ndcX + pm[4] * ndcY + pm[8] * 0.5 + pm[12]) / ow;
      const oy = (pm[1] * ndcX + pm[5] * ndcY + pm[9] * 0.5 + pm[13]) / ow;
      const oz = (pm[2] * ndcX + pm[6] * ndcY + pm[10] * 0.5 + pm[14]) / ow;
      let dx = mw[0] * ox + mw[4] * oy + mw[8] * oz + mw[12] - cx;
      let dy = mw[1] * ox + mw[5] * oy + mw[9] * oz + mw[13] - cy;
      let dz = mw[2] * ox + mw[6] * oy + mw[10] * oz + mw[14] - cz;
      const inv = 1 / Math.hypot(dx, dy, dz);
      dx *= inv;
      dy *= inv;
      dz *= inv;
      let t = 0.4;
      let pt = 0;
      let hit = -1;
      while (t < maxDist) {
        if (cy + dy * t <= ha(cx + dx * t, cz + dz * t)) {
          hit = (t + pt) / 2;
          break;
        }
        pt = t;
        t += 0.4 + t * 0.06;
      }
      dist[r * cols + c] = hit;
    }
  }
  const bytes = new Uint8Array(dist.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return { cols, rows, grid, W, H, dist: btoa(bin) };
}})`;

/** Raw slant-distance grid (Float32Array, `rows` x `cols`, cell = `grid` px)
 * from a RING_PAGE ray-march at the CURRENT pose. -1/NaN = no hit. */
export async function bandDist(page, { grid = 4, maxDist = 60 } = {}) {
  const r = await page.evaluate(`${RING_PAGE}(${JSON.stringify({ grid, maxDist })})`);
  const bytes = new Uint8Array(Buffer.from(r.dist, 'base64'));
  const dist = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  return { rows: r.rows, cols: r.cols, grid, dist };
}

/** Pixel mask (viewport px) of the slant-distance band lo..hi at the CURRENT
 * pose, from a RING_PAGE ray-march. `dist` arrives base64 (see RING_PAGE). */
export async function bandMask(page, { lo = 7, hi = 12, grid = 4, maxDist = 60 } = {}) {
  const { rows, cols, dist } = await bandDist(page, { grid, maxDist });
  const mask = [];
  for (let row = 0; row < rows; row++) {
    for (let c = 0; c < cols; c++) {
      const d = dist[row * cols + c];
      if (d >= lo && d <= hi) mask.push([Math.floor((c + 0.5) * grid), Math.floor((row + 0.5) * grid)]);
    }
  }
  return mask;
}
