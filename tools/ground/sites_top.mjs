/* sites_top.mjs - PT.10b gate: top-down map of the ground-fill site records.
 * Purpose: one picture proving the three species follow HABITAT (no contour
 * rows, no fixed-centre disc): each site is one dot, colour-coded per species,
 * north-up over the DEM window.
 * Usage: node tools/ground/sites_top.mjs <out.png> <tussock.json> <heath.json> <hazel.json> [sizeM=4000]
 *   Each json = { "records": [x,y,z,yaw,scale,variant, ...], "cx": <cam x>, "cz": <cam z> }
 *   (dump them from the page with evalJs; records is a flat number array).
 * Outputs: a PNG (pngjs), 1024 px wide, world 1:1 in aspect, dots 2 px.
 * Invariants: pure Node, no browser; read-only; colours: tussock = green,
 * heather = magenta, hazel = orange-brown.
 * How to change safely: keep the dot order (hazel, heather, tussock) so the
 * small clumps stay visible over the big field. */
import fs from 'node:fs';
import { PNG } from 'pngjs';

const [out, ...ins] = process.argv.slice(2);
if (!out || ins.length < 3) {
  console.error('usage: sites_top.mjs <out.png> <tussock.json> <heath.json> <hazel.json> [sizeM]');
  process.exit(2);
}
const sizeM = Number(ins[3] ?? 4000);
const data = ins.slice(0, 3).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (const d of data) for (let i = 0; i < d.records.length; i += 6) {
  const x = d.records[i], z = d.records[i + 2];
  minX = Math.min(minX, x); maxX = Math.max(maxX, x);
  minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
}
if (!Number.isFinite(minX)) { minX = -sizeM / 2; maxX = sizeM / 2; minZ = -sizeM / 2; maxZ = sizeM / 2; }
const spanX = Math.max(1, maxX - minX), spanZ = Math.max(1, maxZ - minZ);
const W = 1024, H = Math.max(1, Math.round(W * spanZ / spanX));
const png = new PNG({ width: W, height: H });
for (let i = 0; i < W * H; i++) {
  png.data[i * 4] = 16; png.data[i * 4 + 1] = 18; png.data[i * 4 + 2] = 14; png.data[i * 4 + 3] = 255;
}
// world -> pixel: x east = right, z south = down (north-up)
const px = (x) => Math.min(W - 1, Math.max(0, Math.round((x - minX) / spanX * (W - 1))));
const pz = (z) => Math.min(H - 1, Math.max(0, Math.round((z - minZ) / spanZ * (H - 1))));
const dot = (x, z, r, g, b, rad = 1) => {
  for (let dz = -rad; dz <= rad; dz++) for (let dx = -rad; dx <= rad; dx++) {
    const X = px(x) + dx, Z = pz(z) + dz;
    if (X < 0 || Z < 0 || X >= W || Z >= H) continue;
    const o = (Z * W + X) * 4;
    png.data[o] = r; png.data[o + 1] = g; png.data[o + 2] = b;
  }
};
// big field first, rare species last (kept visible)
for (const [i, col] of [[0, [80, 220, 90]], [1, [230, 80, 220]], [2, [240, 160, 60]]]) {
  const d = data[i];
  for (let k = 0; k < d.records.length; k += 6) dot(d.records[k], d.records[k + 2], ...col, i === 2 ? 2 : 1);
}
if (data[2].records.length === 0) void 0;
fs.mkdirSync(new URL('.', `file://${out}`).pathname, { recursive: true });
fs.writeFileSync(out, PNG.sync.write(png));
console.log(`[sites_top] ${out} ${W}x${H} world ${spanX.toFixed(0)}x${spanZ.toFixed(0)} m ` +
  `counts ${data.map((d) => d.records.length / 6).join('/')} (tussock/heath/hazel)`);
