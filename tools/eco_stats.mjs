/* eco_stats.mjs - offline size-structure numbers for the field oaks.
 * Input: the JSON dumped from ?ecoDump=1 (xz, scale, layer, crownR, heights, sample, slope, relief).
 * Output: planted shares, same-class neighbour fraction, sandwich count, relief/slope by size,
 *   and medium's edge/interior split. Pure JS, no browser, no THREE. */
import fs from 'node:fs';

const dump = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const n = dump.layer.length, R = 40, CELL = 16, NEIGH = 30;
const SIZES = ['small', 'medium', 'big', 'veryBig'];
const HEIGHTS = [6, 12, 18, 25];
const sizeOf = dump.heights.map((h) => SIZES[HEIGHTS.reduce((a, v, i) =>
  Math.abs(v - h) < Math.abs(HEIGHTS[a] - h) ? i : a, 0)]);
const cls = new Int8Array(n);
for (let i = 0; i < n; i++) cls[i] = sizeOf[dump.layer[i]] === 'medium' ? 1
  : sizeOf[dump.layer[i]] === 'veryBig' ? 3 : sizeOf[dump.layer[i]] === 'big' ? 2 : 0;
const shares = [0, 0, 0, 0];
for (let i = 0; i < n; i++) shares[cls[i]]++;
const share = shares.map((v) => v / n);

const key = (x, z, step) => `${Math.floor(x / step)},${Math.floor(z / step)}`;
const grid = new Map();
for (let i = 0; i < n; i++) {
  const k = key(dump.xz[i * 2], dump.xz[i * 2 + 1], CELL);
  if (!grid.has(k)) grid.set(k, []);
  grid.get(k).push(i);
}
const nearXY = (x, z, radius, step) => {
  const out = [];
  const ix = Math.floor(x / step), iz = Math.floor(z / step), span = Math.ceil(radius / step);
  for (let a = ix - span; a <= ix + span; a++) for (let b = iz - span; b <= iz + span; b++) {
    for (const j of grid.get(`${a},${b}`) ?? []) {
      const dx = dump.xz[j * 2] - x, dz = dump.xz[j * 2 + 1] - z;
      if (dx * dx + dz * dz <= radius * radius) out.push(j);
    }
  }
  return out;
};
let sameSum = 0, sameN = 0, sandwiches = 0;
const medR = dump.crownR[dump.heights.findIndex((h) => Math.abs(h - 12) < 1)] ?? 5.1;
const vbR = dump.crownR[dump.heights.findIndex((h) => Math.abs(h - 25) < 1)] ?? 10.7;
for (let i = 0; i < n; i++) {
  const ns = nearXY(dump.xz[i * 2], dump.xz[i * 2 + 1], NEIGH, CELL);
  if (ns.length) { sameSum += ns.filter((j) => cls[j] === cls[i]).length / ns.length; sameN++; }
  if (cls[i] === 1) {
    const reach = 1.5 * (medR * dump.scale[i] + vbR);
    if (nearXY(dump.xz[i * 2], dump.xz[i * 2 + 1], reach, CELL).filter((j) => cls[j] === 3).length >= 2) sandwiches++;
  }
}
const expected = Math.PI * R * R / (5.5 * 5.5);
const interior = (x, z) => Math.min(1, nearXY(x, z, R, CELL).length / expected);
let edgeN = 0, edgeMed = 0, innerN = 0, innerMed = 0;
for (let i = 0; i < n; i++) {
  const v = dump.interior ? dump.interior[i] : interior(dump.xz[i * 2], dump.xz[i * 2 + 1]);
  if (v < 0.3) { edgeN++; if (cls[i] === 1) edgeMed++; } else { innerN++; if (cls[i] === 1) innerMed++; }
}
console.log(JSON.stringify({
  planted: n, shares: Object.fromEntries(SIZES.map((s, i) => [s, +share[i].toFixed(4)])),
  sameClass30m: +(sameSum / sameN).toFixed(4), sandwiches,
  bySize: Object.fromEntries(SIZES.map((s, c) => {
    const idx = dump.sample.map((i, k) => [i, k]).filter(([i]) => cls[i] === c);
    const mean = (a) => idx.length ? idx.reduce((t, [, k]) => t + a[k], 0) / idx.length : 0;
    const r = dump.ecoRelief ?? dump.relief;
    return [s, { reliefM: +mean(r).toFixed(2), slopeDeg: +mean(dump.slope).toFixed(2), n: idx.length }];
  })),
  edgeMediumShare: +(edgeMed / Math.max(1, edgeN)).toFixed(4),
  interiorMediumShare: +(innerMed / Math.max(1, innerN)).toFixed(4)
}, null, 2));
