/* impmatch.mjs - MATCH RULES §C5 numeric gate for one impostor-vs-mesh pose pair.
 *
 * Inputs: two PNG plates (mesh-only and impostor-only, SAME camera / wind off / 3 sun angles are
 * separate invocations) + thresholds. Outputs: one JSON with IoU / luma Δ / chroma ΔE / tile p95 /
 * bbox delta and a diff heat-map jpg. A kind misses the gate if ANY rule fails.
 * Invariants: pure pixel math (no renderer); only the plant's screen box is compared (alpha > 0.5
 * masks the silhouette). Uses sharp (pinned) to decode PNGs. Runs on the 3060 box or locally.
 * Usage: node tools/impmatch.mjs <mesh.png> <impostor.png> <out.json> [out-heatmap.jpg]
 */
import fs from 'node:fs';
import sharp from 'sharp';

const [meshPath, impPath, outJson, outHeat = ''] = process.argv.slice(2);
if (!meshPath || !impPath || !outJson) {
  console.error('usage: node tools/impmatch.mjs <mesh.png> <impostor.png> <out.json> [heat.jpg]');
  process.exit(2);
}

const RULES = { iou: 0.92, luma: 0.03, dE: 3, tileP95: 0.08, bboxPx: 1 };
const TILE = 16;

const load = async (p) => {
  const { data, info } = await sharp(p).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height, ch: info.channels };
};

/** sRGB -> linear luminance (BT.709) and CIELAB for ΔE. */
const srgbToLin = (u) => (u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4);
function lab(r, g, b) {
  const R = srgbToLin(r), G = srgbToLin(g), B = srgbToLin(b);
  let x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  let y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  let z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  x = f(x); y = f(y); z = f(z);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

function analyse(mesh, imp) {
  if (mesh.w !== imp.w || mesh.h !== imp.h) throw new Error(`size mismatch ${mesh.w}x${mesh.h} vs ${imp.w}x${imp.h}`);
  const { w, h } = mesh;
  let inter = 0, uni = 0, lumaN = 0, lumaD = 0, dEN = 0, dES = 0;
  const heat = new Uint8Array(w * h * 3);
  let mbox = [w, h, -1, -1], ibox = [w, h, -1, -1];
  const tileAbs = new Float64Array(Math.ceil(w / TILE) * Math.ceil(h / TILE));
  const tileN = new Uint32Array(tileAbs.length);

  const px = (img, i) => [img.data[i * img.ch] / 255, img.data[i * img.ch + 1] / 255, img.data[i * img.ch + 2] / 255, img.data[i * img.ch + 3] / 255];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const [mr, mg, mb, ma] = px(mesh, i);
    const [ir, ig, ib, ia] = px(imp, i);
    const mm = ma > 0.5, im = ia > 0.5;
    if (mm || im) { uni++; if (mm && im) inter++; }
    if (mm) { mbox = [Math.min(mbox[0], x), Math.min(mbox[1], y), Math.max(mbox[2], x), Math.max(mbox[3], y)]; }
    if (im) { ibox = [Math.min(ibox[0], x), Math.min(ibox[1], y), Math.max(ibox[2], x), Math.max(ibox[3], y)]; }
    const a = 0.2126 * mr + 0.7152 * mg + 0.0722 * mb;
    const b = 0.2126 * ir + 0.7152 * ig + 0.0722 * ib;
    if (mm && im) {
      const dl = Math.abs(a - b);
      lumaN += a; lumaD += Math.abs(a - b);
      const L1 = lab(mr, mg, mb), L2 = lab(ir, ig, ib);
      dES += Math.hypot(L1[0] - L2[0], L1[1] - L2[1], L1[2] - L2[2]);
      dEN++;
      const ti = Math.floor(y / TILE) * Math.ceil(w / TILE) + Math.floor(x / TILE);
      tileAbs[ti] += dl; tileN[ti]++;
    }
    const heatV = Math.min(255, Math.round(Math.abs(a - b) * 1020));
    heat[i * 3] = heatV; heat[i * 3 + 1] = Math.round(heatV * 0.4); heat[i * 3 + 2] = 0;
  }
  const tiles = Array.from(tileAbs).map((v, i) => (tileN[i] ? v / tileN[i] : 0)).sort((a, b) => a - b);
  const tileP95 = tiles.length ? tiles[Math.floor(tiles.length * 0.95)] : 0;
  const iou = uni ? inter / uni : 0;
  const lumaRel = lumaN ? lumaD / lumaN : 0;
  const dE = dEN ? dES / dEN : 0;
  const bboxDelta = Math.max(
    Math.abs(mbox[0] - ibox[0]), Math.abs(mbox[1] - ibox[1]),
    Math.abs((mbox[2] - mbox[0]) - (ibox[2] - ibox[0])),
    Math.abs((mbox[3] - mbox[1]) - (ibox[3] - ibox[1]))
  );
  const pass = {
    iou: iou >= RULES.iou, luma: lumaRel <= RULES.luma, dE: dE <= RULES.dE,
    tileP95: tileP95 <= RULES.tileP95, bbox: bboxDelta <= RULES.bboxPx
  };
  return {
    iou: +iou.toFixed(4), lumaRel: +lumaRel.toFixed(4), dE: +dE.toFixed(3),
    tileP95: +tileP95.toFixed(4), bboxDelta, meshBox: mbox, impBox: ibox,
    comparedPx: dEN, rules: RULES, pass, overall: Object.values(pass).every(Boolean),
    heat, w, h
  };
}

const mesh = await load(meshPath), imp = await load(impPath);
const result = analyse(mesh, imp);
const { heat, w, h, ...report } = result;
fs.writeFileSync(outJson, JSON.stringify(report, null, 2));
if (outHeat) await sharp(heat, { raw: { width: w, height: h, channels: 3 } }).jpeg().toFile(outHeat);
console.log(JSON.stringify(report));
process.exit(report.overall ? 0 : 1);
