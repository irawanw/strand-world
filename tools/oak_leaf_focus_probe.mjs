#!/usr/bin/env node
/* oak_leaf_focus_probe.mjs - OAK3-N3 debug: print the outermost SOTM leaf and its neighbours. */
import { SOTM_ROW_V1 } from '../src/config/trees/heroRow.ts';
import { growTo } from '../src/render/veg/tree/grow.ts';
import { placeLeaves } from '../src/render/veg/tree/leaves.ts';

const seed = Number(process.argv[2] ?? 1);
const g = growTo(SOTM_ROW_V1, seed);
const placed = placeLeaves(g.sk, g.radii, g.sf, SOTM_ROW_V1.leaf, seed, g.clusters);
let best = -Infinity, bx = 0, by = 0, bz = 0;
for (const it of placed.items) {
  const r = Math.hypot(it.p[0], it.p[2]);
  if (r > best) { best = r; bx = it.p[0]; by = it.p[1]; bz = it.p[2]; }
}
let n = 0;
for (const it of placed.items) {
  if (Math.hypot(it.p[0] - bx, it.p[1] - by, it.p[2] - bz) < 0.3) n++;
}
console.log('outermost leaf', bx.toFixed(2), by.toFixed(2), bz.toFixed(2), 'neighbours within 0.3m', n);
